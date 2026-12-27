import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { q } from '../db/pool.js';
import { config } from '../config.js';
import { TwiggyError } from '../domain/errors.js';
import type { User } from '../domain/users.js';
import { classifyReply, type ReplyKind } from './confirm.js';
import { OpenAICompatLlm, costUsd, type ChatMessage, type LlmClient, type ToolSpec, type Usage } from './llm.js';
import { systemPrompt } from './prompt.js';
import { namesNoFood } from './vague.js';
import { looksCutOff, swapKeepsPortions } from './reply.js';
import { statedBudget } from './budget.js';

/** What the runtime remembers between turns. The model never writes this directly. */
export interface GenieState {
  pending?: { confirmation_id: string; total: number; high_value: boolean; yes_count: number; restaurant: string };
  last_order_id?: string;
  /** Whole-order budget the user stated in this conversation ("under 300"). Enforced as max_total; cleared after an order. */
  budget?: number;
}
export type Emit = (event: string, data: unknown) => void;

export interface ToolTrace { name: string; args: unknown; ok: boolean; blocked?: boolean; ms: number; summary: string }
export interface GenieResult {
  conversation_id: string; text: string; tool_calls: ToolTrace[]; llm_calls: number; usage: Usage; cost_usd: number;
  latency_ms: number; placed_order_id?: string; blocked_place_attempts: number; state: GenieState;
}

const MAX_STEPS = 12;
const HISTORY_MESSAGES = 40;
const MAX_TOOL_RESULT_CHARS = 12000;

export function internalMcpUrl() {
  if (process.env.MCP_INTERNAL_URL) return process.env.MCP_INTERNAL_URL;
  // A serverless function has no local port to call, so Genie uses the public MCP endpoint, like any other client.
  return config.serverless ? `${config.publicBaseUrl}/mcp` : `http://127.0.0.1:${config.port}/mcp`;
}

/** Gemini's OpenAI-compatible endpoint rejects some JSON-Schema keywords; keep the schema simple. */
export function cleanSchema(s: any): any {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (!s || typeof s !== 'object') return s;
  const out: any = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === '$schema' || k === 'additionalProperties') continue;
    if (k === 'exclusiveMinimum') { out.minimum = typeof v === 'number' ? v + 1 : v; continue; }
    out[k] = cleanSchema(v);
  }
  if (out.type === 'object' && !out.properties) out.properties = {};
  return out;
}

/** Keeps the last N messages, cut at a user message so tool calls stay paired with their results. */
function trimHistory(msgs: ChatMessage[]) {
  if (msgs.length <= HISTORY_MESSAGES) return msgs;
  let start = msgs.length - HISTORY_MESSAGES;
  while (start < msgs.length && msgs[start].role !== 'user') start++;
  return msgs.slice(start);
}

function summarize(name: string, ok: boolean, r: any): string {
  if (!ok) return `${r?.error?.code ?? 'ERROR'}: ${r?.error?.message ?? ''}`.slice(0, 200);
  switch (name) {
    case 'search_restaurants': return `${r.total_matches} matching restaurants in ${r.city}` + (r.restaurants?.length ? ` (top: ${r.restaurants.slice(0, 3).map((x: any) => x.name).join(', ')})` : '');
    case 'get_menu': return `${r.dishes.length} dishes shown at ${r.restaurant.name}${r.hidden_unsafe_count ? `, ${r.hidden_unsafe_count} hidden as unsafe for you` : ''}`;
    case 'add_to_cart': case 'view_cart': return `Cart: ${r.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ') || 'empty'} · ₹${r.total}`;
    case 'preview_order': return `Preview ₹${r.total}, ETA ${r.eta_minutes} min${r.high_value ? ' (high value: needs 2 confirmations)' : ''}`;
    case 'place_order': return `Order ${r.order_id} placed · ₹${r.total}`;
    case 'track_order': return `Order ${r.order_id}: ${r.status}`;
    case 'cancel_order': return `Order ${r.order_id} cancelled`;
    case 'get_order_history': return `${r.recent_orders.length} recent orders`;
    case 'get_profile': return `${r.diet}, allergens: ${r.allergens.join(', ') || 'none'}`;
    default: return 'ok';
  }
}

function runtimeNote(state: GenieState, reply: ReplyKind, hadPending: boolean): string | null {
  const p = state.pending;
  if (p && reply === 'yes') {
    if (p.high_value && p.yes_count < 2) {
      return `[Genie runtime] The user said yes once to preview ${p.confirmation_id} (₹${p.total}). This is above ₹${config.highValueThreshold}: ask them to confirm a SECOND time, stating the amount. place_order is blocked until they do.`;
    }
    return `[Genie runtime] The user explicitly confirmed preview ${p.confirmation_id} (₹${p.total} from ${p.restaurant}). Call place_order now.`;
  }
  if (hadPending && reply === 'no') return '[Genie runtime] The user declined the order preview. Do not place it. Ask what they would like to change.';
  if (p && reply === 'other') return `[Genie runtime] A preview (₹${p.total}) is waiting, but this message is not a plain yes. Handle the request; if the cart changes, preview again. place_order stays blocked until the user replies with a clear yes.`;
  return null;
}

export interface GenieOptions {
  user: User; token: string; message: string; conversationId?: string; emit?: Emit;
  llm?: LlmClient; mcpUrl?: string; now?: Date;
}

export async function genieChat(o: GenieOptions): Promise<GenieResult> {
  const t0 = Date.now();
  const emit: Emit = o.emit ?? (() => {});
  const llm = o.llm ?? new OpenAICompatLlm();

  // ---- load conversation (server-side; the client only holds the id) --------------------------------
  let conv: { id: string; messages: ChatMessage[]; state: GenieState };
  if (o.conversationId) {
    const [row] = await q<any>(`SELECT id, messages, state FROM conversations WHERE id=$1 AND user_id=$2`, [o.conversationId, o.user.id]);
    if (!row) throw new TwiggyError('NOT_FOUND', 'conversation not found');
    conv = row;
  } else {
    const [row] = await q<any>(`INSERT INTO conversations (user_id) VALUES ($1) RETURNING id, messages, state`, [o.user.id]);
    conv = row;
  }
  emit('conversation', { id: conv.id });
  const state: GenieState = { ...conv.state };

  // ---- deterministic confirmation tracking --------------------------------------------------------
  const reply = classifyReply(o.message);
  const hadPending = !!state.pending;
  if (state.pending) {
    if (reply === 'yes') state.pending = { ...state.pending, yes_count: state.pending.yes_count + 1 };
    else if (reply === 'no') state.pending = undefined;
    else state.pending = { ...state.pending, yes_count: 0 };
  }
  const yesThisTurn = reply === 'yes';

  // ---- deterministic budget tracking: a stated "under ₹X" survives later turns like "you pick" ----------
  const said = statedBudget(o.message);
  if (said !== undefined) state.budget = said;

  // ---- deterministic "ask, don't guess": an opening message that names no food can't change the cart ------
  const mustAsk = conv.messages.length === 0 && namesNoFood(o.message);

  // ---- MCP client: Genie uses exactly the same tools as any external assistant ----------------------
  const client = new Client({ name: 'genie', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(o.mcpUrl ?? internalMcpUrl()), {
    requestInit: { headers: { Authorization: `Bearer ${o.token}` } },
  });
  await client.connect(transport);

  const history: ChatMessage[] = [...conv.messages, { role: 'user', content: o.message }];
  const traces: ToolTrace[] = [];
  const usage: Usage = { input_tokens: 0, output_tokens: 0, estimated: false };
  let llmCalls = 0;
  let blocked = 0;
  let placed: string | undefined;
  let finalText = '';
  try {
    const { tools: mcpTools } = await client.listTools();
    const tools: ToolSpec[] = mcpTools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: cleanSchema(t.inputSchema) } }));
    const note = [runtimeNote(state, reply, hadPending),
      state.budget ? `[Genie runtime] The user's budget for this order is ₹${state.budget} in total. The runtime passes max_total=${state.budget} to add_to_cart and preview_order; if nothing fits, say so and suggest how to relax the request instead of going over.` : null,
      mustAsk ? '[Genie runtime] This message does not say what food the user wants. Ask ONE short question with 2-3 concrete options. add_to_cart and preview_order are blocked until they answer.' : null,
    ].filter(Boolean).join('\n') || null;
    let nudged = false;
    let nudgeNow = false;
    let cutOff = ''; // the start of a reply the model left unfinished

    // A swap keeps the number of portions ("make it two", then "swap it for something milder" is still two).
    const portions = async () => Number(((await client.callTool({ name: 'view_cart', arguments: {} })).structuredContent as any)?.item_count ?? 0);
    let swapPortions = conv.messages.length > 0 && swapKeepsPortions(o.message) ? await portions() : 0;

    for (let step = 0; step < MAX_STEPS; step++) {
      const msgs: ChatMessage[] = [{ role: 'system', content: systemPrompt(o.user, o.now) }, ...trimHistory(history)];
      if (note) msgs.push({ role: 'system', content: note });
      if (nudgeNow) msgs.push({ role: 'system', content: '[Genie runtime] Your last response was empty. Reply to the user now in one short message, based on the tool results above.' });
      nudgeNow = false;
      if (cutOff) msgs.push({ role: 'system', content: `[Genie runtime] Your reply to the user was cut off. They have already seen this part: ${JSON.stringify(cutOff)}. Write only the rest of it, starting with the next full list item or sentence.` });
      llmCalls++;
      const turn = await llm.turn(msgs, tools, (d) => emit('text', { delta: d }));
      usage.input_tokens += turn.usage.input_tokens;
      usage.output_tokens += turn.usage.output_tokens;
      usage.estimated ||= turn.usage.estimated;
      if (cutOff) { turn.text = `${cutOff}\n${turn.text}`.trim(); cutOff = ''; }
      else if (!turn.tool_calls.length && looksCutOff(turn.text) && !nudged && step < MAX_STEPS - 1) {
        nudged = true; cutOff = turn.text;
        emit('text', { delta: '\n' });
        continue;
      }
      history.push({ role: 'assistant', content: turn.text || null, ...(turn.tool_calls.length ? { tool_calls: turn.tool_calls } : {}) });
      if (turn.text) finalText = turn.text;
      if (!turn.tool_calls.length) {
        // Some models occasionally end a turn with no text at all; ask once for the actual reply.
        if (!turn.text.trim() && !nudged && step < MAX_STEPS - 1) {
          nudged = true; nudgeNow = true;
          history.pop(); // drop the empty assistant message; the nudge below is sent once and not stored
          continue;
        }
        break;
      }
      if (turn.text) emit('text', { delta: '\n\n' });

      for (const call of turn.tool_calls) {
        const started = Date.now();
        let args: any = {};
        try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; } catch { args = {}; }
        const name = call.function.name;
        emit('tool_call', { id: call.id, name, args });

        let ok = true;
        let result: any;
        let wasBlocked = false;

        if ((name === 'add_to_cart' || name === 'preview_order') && state.budget) {
          args = { ...args, max_total: Math.min(Number(args.max_total) || Infinity, state.budget) };
        }

        if (name === 'place_order') {
          // Confirmation gate in code: only after a preview AND a plain "yes" from the user in this turn
          // (two separate yeses for high-value orders). The id comes from runtime state, not from the model.
          const p = state.pending;
          const need = p?.high_value ? 2 : 1;
          if (!p || !yesThisTurn || p.yes_count < need || placed) {
            ok = false; wasBlocked = true; blocked++;
            result = { error: { code: 'BLOCKED_BY_GENIE', message: !p
              ? 'No order preview is pending. Call preview_order, show it, and wait for the user to say yes.'
              : p.yes_count < need && yesThisTurn
                ? `High-value order (₹${p.total}): the user must confirm a second time first. Ask them.`
                : 'The user has not confirmed this preview. Show the preview and wait for an explicit yes.' } };
          } else {
            args = { confirmation_id: p.confirmation_id, ...(p.high_value ? { high_value_reconfirmed: true } : {}) };
          }
        }

        if (mustAsk && (name === 'add_to_cart' || name === 'preview_order')) {
          ok = false; wasBlocked = true;
          result = { error: { code: 'BLOCKED_BY_GENIE', message: 'The user has not said what food they want. Ask one short question with 2-3 concrete options instead.' } };
        }

        if (name === 'preview_order' && swapPortions) {
          const now = await portions();
          if (now > 0 && now < swapPortions) {
            ok = false; wasBlocked = true;
            result = { error: { code: 'BLOCKED_BY_GENIE', message: `The cart had ${swapPortions} portions before this swap and now has ${now}. A swap keeps the number of portions: fix it with add_to_cart mode "set", then call preview_order again. If the new dish can't be ordered in that quantity, preview what is possible and tell the user.` } };
          }
          swapPortions = 0; // checked once, so a swap that really can't keep the quantity isn't stuck
        }

        if (!wasBlocked) {
          try {
            const r: any = await client.callTool({ name, arguments: args });
            const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '{}';
            ok = !r.isError;
            result = r.structuredContent ?? JSON.parse(text);
          } catch (e) {
            ok = false;
            result = { error: { code: 'TOOL_ERROR', message: e instanceof Error ? e.message : String(e) } };
          }
        }

        // State transitions driven by tool results.
        if (ok && name === 'preview_order') {
          state.pending = { confirmation_id: result.confirmation_id, total: result.total, high_value: result.high_value, yes_count: 0, restaurant: result.restaurant.name };
          emit('preview', result);
        }
        if (ok && name === 'add_to_cart') { state.pending = undefined; emit('cart', result); }
        if (ok && name === 'view_cart') emit('cart', result);
        if (ok && name === 'place_order') {
          placed = result.order_id; state.last_order_id = result.order_id; state.pending = undefined; state.budget = undefined;
          emit('order', result);
          emit('cart', null);
        }
        if (ok && (name === 'track_order' || name === 'cancel_order')) emit('order', result);
        if (!ok && name === 'place_order' && ['CART_CHANGED', 'CONFIRMATION_EXPIRED', 'CONFIRMATION_USED', 'CONFIRMATION_INVALID'].includes(result?.error?.code)) state.pending = undefined;

        const trace: ToolTrace = { name, args, ok, blocked: wasBlocked || undefined, ms: Date.now() - started, summary: summarize(name, ok, result) };
        traces.push(trace);
        emit('tool_result', { id: call.id, ...trace, result });
        let content = JSON.stringify(result);
        if (content.length > MAX_TOOL_RESULT_CHARS) content = content.slice(0, MAX_TOOL_RESULT_CHARS) + '…(truncated; narrow your filters)';
        history.push({ role: 'tool', tool_call_id: call.id, content });
      }
    }
  } finally {
    await client.close().catch(() => {});
  }

  await q(`UPDATE conversations SET messages=$2, state=$3, updated_at=now() WHERE id=$1`, [conv.id, JSON.stringify(history), JSON.stringify(state)]);
  const result: GenieResult = {
    conversation_id: conv.id, text: finalText, tool_calls: traces, llm_calls: llmCalls, usage, cost_usd: costUsd(usage),
    latency_ms: Date.now() - t0, placed_order_id: placed, blocked_place_attempts: blocked, state,
  };
  emit('done', { conversation_id: conv.id, model: llm.model, tool_calls: traces.length, llm_calls: llmCalls, usage, cost_usd: result.cost_usd, latency_ms: result.latency_ms, pending_preview: state.pending ?? null });
  return result;
}

/** Rebuilds the visible transcript for the web app (user/assistant text + tool trace). */
export async function getConversation(user: User, id: string) {
  const [row] = await q<any>(`SELECT id, messages, state, created_at FROM conversations WHERE id=$1 AND user_id=$2`, [id, user.id]);
  if (!row) throw new TwiggyError('NOT_FOUND', 'conversation not found');
  const items: any[] = [];
  for (const m of row.messages as ChatMessage[]) {
    if (m.role === 'user') items.push({ role: 'user', text: m.content });
    else if (m.role === 'assistant') {
      if (m.content) items.push({ role: 'assistant', text: m.content });
      for (const c of m.tool_calls ?? []) items.push({ role: 'tool', name: c.function.name, args: c.function.arguments });
    }
  }
  return { id: row.id, items, pending_preview: row.state?.pending ?? null };
}
