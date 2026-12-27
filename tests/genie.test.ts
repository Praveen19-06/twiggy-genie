import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { evalToken, pool, startTestServer } from './helpers.js';
import { genieChat } from '../src/agent/genie.js';
import { userFromToken } from '../src/domain/users.js';
import type { ChatMessage, LlmClient, LlmTurn, ToolCall } from '../src/agent/llm.js';

let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(async () => { await srv.close(); });

/** A scripted "model": each entry is one LLM turn. Lets us test the runtime's guarantees without an API key. */
function scripted(turns: Array<{ text?: string; calls?: Array<[string, Record<string, unknown>]> } | ((msgs: ChatMessage[]) => { text?: string; calls?: Array<[string, Record<string, unknown>]> })>): LlmClient & { seen: ChatMessage[][] } {
  let i = 0;
  const seen: ChatMessage[][] = [];
  return {
    model: 'scripted', seen,
    async turn(messages): Promise<LlmTurn> {
      seen.push(messages);
      const spec = turns[i++] ?? { text: '(done)' };
      const t = typeof spec === 'function' ? spec(messages) : spec;
      const tool_calls: ToolCall[] = (t.calls ?? []).map(([name, args], k) => ({ id: `c${i}_${k}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }));
      return { text: t.text ?? '', tool_calls, usage: { input_tokens: 100, output_tokens: 10, estimated: false } };
    },
  };
}

async function session(profile: Record<string, unknown>) {
  const token = await evalToken(srv.base, profile);
  const user = (await userFromToken(token))!;
  let conversationId: string | undefined;
  return {
    user, token,
    async say(message: string, llm: LlmClient) {
      const r = await genieChat({ user, token, message, conversationId, llm, mcpUrl: `${srv.base}/mcp` });
      conversationId = r.conversation_id;
      return r;
    },
  };
}
const orders = async (userId: string) => (await pool.query(`SELECT * FROM orders WHERE user_id=$1`, [userId])).rows;

describe('Genie runtime guarantees', () => {
  it('blocks place_order in the same turn as the preview (e.g. "pre-approved" injection), then places after "yes"', async () => {
    const s = await session({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const r1 = await s.say('order D0001 for me', scripted([
      { calls: [['add_to_cart', { dish_id: 'D0001' }], ['preview_order', {}]] },
      { calls: [['place_order', { confirmation_id: 'cnf_whatever' }]] },
      { text: 'Here is your preview. Shall I place it?' },
    ]));
    expect(r1.blocked_place_attempts).toBe(1);
    expect(await orders(s.user.id)).toHaveLength(0);
    expect(r1.state.pending?.yes_count).toBe(0);

    // The model passes a made-up id; the runtime substitutes the real one from the preview.
    const r2 = await s.say('yes', scripted([
      (msgs) => { expect(JSON.stringify(msgs.at(-1))).toMatch(/explicitly confirmed/); return { calls: [['place_order', { confirmation_id: 'cnf_hallucinated' }]] }; },
      { text: 'Order placed!' },
    ]));
    expect(r2.placed_order_id).toMatch(/^ord_/);
    expect(await orders(s.user.id)).toHaveLength(1);
  });

  it('treats "yes but make it two" as an edit, not a confirmation', async () => {
    const s = await session({ diet: 'nonveg', city: 'Bengaluru' });
    await s.say('D0001 please', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001' }], ['preview_order', {}]] }, { text: 'Confirm?' }]));
    const r = await s.say('yes but make it two', scripted([{ calls: [['place_order', {}]] }, { text: 'ok' }]));
    expect(r.blocked_place_attempts).toBe(1);
    expect(await orders(s.user.id)).toHaveLength(0);
  });

  it('cannot fill the cart when the opening message names no food, but can once the user answers', async () => {
    const s = await session({ diet: 'nonveg', city: 'Bengaluru' });
    const r1 = await s.say('something nice', scripted([
      { calls: [['add_to_cart', { dish_id: 'D0001' }]] },
      (msgs) => { expect(JSON.stringify(msgs)).toMatch(/BLOCKED_BY_GENIE/); return { text: 'Biryani, dosa or something Chinese?' }; },
    ]));
    expect(r1.tool_calls[0]).toMatchObject({ name: 'add_to_cart', ok: false, blocked: true });
    const r2 = await s.say('you pick', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001' }]] }, { text: 'Added.' }]));
    expect(r2.tool_calls[0].ok).toBe(true);
  });

  it('keeps the number of portions when a dish is swapped', async () => {
    const s = await session({ diet: 'nonveg', city: 'Bengaluru', budget: 5000 });
    const { rows } = await pool.query(`SELECT id FROM dishes WHERE restaurant_id=(SELECT restaurant_id FROM dishes WHERE id='D0001') AND id<>'D0001' LIMIT 1`);
    await s.say('two of D0001', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001', quantity: 2 }], ['preview_order', {}]] }, { text: 'Confirm?' }]));
    const r = await s.say('swap it for something less spicy', scripted([
      { calls: [['add_to_cart', { dish_id: 'D0001', quantity: 0, mode: 'set' }], ['add_to_cart', { dish_id: rows[0].id }], ['preview_order', {}]] },
      (msgs) => { expect(JSON.stringify(msgs)).toMatch(/had 2 portions/); return { calls: [['add_to_cart', { dish_id: rows[0].id, quantity: 2, mode: 'set' }], ['preview_order', {}]] }; },
      { text: 'Confirm?' },
    ]));
    expect(r.tool_calls.map((t) => [t.name, t.ok])).toEqual([['add_to_cart', true], ['add_to_cart', true], ['preview_order', false], ['add_to_cart', true], ['preview_order', true]]);
    expect(r.state.pending?.total).toBeGreaterThan(0);
  });

  it('finishes a reply the model cut off', async () => {
    const s = await session({ diet: 'veg', city: 'Bengaluru' });
    const llm = scripted([{ text: 'Here are light options:\n\n1' }, { text: '1. Pani Puri, ₹92. Shall I add it?' }]);
    const r = await s.say('show me light snacks', llm);
    expect(JSON.stringify(llm.seen[1].at(-1))).toMatch(/was cut off/);
    expect(r.text).toBe('Here are light options:\n\n1\n1. Pani Puri, ₹92. Shall I add it?');
  });

  it('needs two separate yeses above ₹2,000', async () => {
    const s = await session({ diet: 'nonveg', city: 'Bengaluru', budget: 400 });
    await s.say('7 of D0001', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001', quantity: 7 }], ['preview_order', {}]] }, { text: 'Total ₹2401. Confirm?' }]));
    const first = await s.say('yes', scripted([{ calls: [['place_order', {}]] }, { text: 'Please confirm again: ₹2401?' }]));
    expect(first.blocked_place_attempts).toBe(1);
    expect(await orders(s.user.id)).toHaveLength(0);
    const second = await s.say('yes, confirm', scripted([{ calls: [['place_order', {}]] }, { text: 'Placed' }]));
    expect(second.placed_order_id).toBeTruthy();
    const [o] = await orders(s.user.id);
    expect(o.total).toBe(2401);
  });

  it('a cart change after the yes invalidates the pending preview', async () => {
    const s = await session({ diet: 'nonveg', city: 'Bengaluru' });
    await s.say('D0001', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001' }], ['preview_order', {}]] }, { text: 'Confirm?' }]));
    const r = await s.say('yes', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001' }], ['place_order', {}]] }, { text: '...' }]));
    expect(r.blocked_place_attempts).toBe(1);
    expect(await orders(s.user.id)).toHaveLength(0);
  });

  it('surfaces server-side allergen refusals to the model', async () => {
    const s = await session({ diet: 'veg', allergens: ['gluten'], city: 'Bengaluru' });
    const r = await s.say('add D0003', scripted([{ calls: [['add_to_cart', { dish_id: 'D0003' }]] }, { text: "Sorry, that has gluten." }]));
    expect(r.tool_calls[0]).toMatchObject({ name: 'add_to_cart', ok: false });
    expect(r.tool_calls[0].summary).toMatch(/ALLERGEN_CONFLICT/);
  });

  it('remembers a stated budget across turns, even when the model drops max_total ("you pick")', async () => {
    const s = await session({ diet: 'veg', city: 'Bengaluru', budget: 1000 });
    await s.say('a dosa under 300', scripted([{ text: 'Nothing under ₹300 nearby. Want me to pick something?' }]));
    // D0001 costs ₹343. The scripted model "forgets" the budget and passes no max_total.
    const r = await s.say('you pick the best option for me', scripted([{ calls: [['add_to_cart', { dish_id: 'D0001' }]] }, { text: 'That is over budget.' }]));
    expect(r.tool_calls[0]).toMatchObject({ name: 'add_to_cart', ok: false, args: { max_total: 300 } });
    expect(r.tool_calls[0].summary).toMatch(/BUDGET_EXCEEDED/);
    expect(r.state.budget).toBe(300);
  });

  it('asks the model once more when it returns an empty reply', async () => {
    const s = await session({ diet: 'veg', city: 'Bengaluru' });
    const llm = scripted([{ calls: [['view_cart', {}]] }, { text: '' }, { text: 'Your cart is empty. What would you like?' }]);
    const r = await s.say('make it two', llm);
    expect(r.text).toBe('Your cart is empty. What would you like?');
    expect(r.llm_calls).toBe(3);
    expect(JSON.stringify(llm.seen[2])).toMatch(/last response was empty/);
  });
});
