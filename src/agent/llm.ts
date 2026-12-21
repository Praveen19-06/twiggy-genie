import OpenAI from 'openai';
import { config } from '../config.js';

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
/** extra_content carries provider data that must be sent back unchanged (Gemini 3 thought_signature). */
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: Record<string, unknown> }
export interface ToolSpec { type: 'function'; function: { name: string; description?: string; parameters: Record<string, unknown> } }
export interface Usage { input_tokens: number; output_tokens: number; estimated: boolean }
export interface LlmTurn { text: string; tool_calls: ToolCall[]; usage: Usage }

/** Anything that can run one model turn with tools, streaming text deltas through onText. */
export interface LlmClient {
  model: string;
  turn(messages: ChatMessage[], tools: ToolSpec[], onText: (delta: string) => void): Promise<LlmTurn>;
}

const estimate = (s: string) => Math.ceil(s.length / 4);

/** Works with any OpenAI-compatible endpoint (Gemini, Groq, OpenRouter, OpenAI). */
export class OpenAICompatLlm implements LlmClient {
  private client: OpenAI;
  constructor(public model = config.llm.model, apiKey = config.llm.apiKey, baseURL = config.llm.baseUrl) {
    if (!apiKey) throw new Error('LLM_API_KEY is not set. Add it to .env (see .env.example).');
    this.client = new OpenAI({ apiKey, baseURL, maxRetries: 2, timeout: 60_000 });
  }

  /**
   * Opens the stream. Rate limits (429) are retried after the delay the provider suggests
   * ("Please retry in 22.8s" on Gemini; the SDK's own short backoff only burns more quota).
   */
  private async open(body: any, attempts = 5) {
    for (let a = 1; ; a++) {
      try {
        return await this.client.chat.completions.create(body);
      } catch (e: any) {
        const msg = JSON.stringify(e?.error ?? '') + String(e?.message ?? '');
        // Per-minute limits (429) and overload (503) pass; a per-day quota does not, so fail fast on it.
        const retryable = (e?.status === 429 && !/PerDay/i.test(msg)) || e?.status === 503;
        if (!retryable || a >= attempts) throw e;
        const hinted = /retry in ([\d.]+)s/i.exec(msg)?.[1];
        const waitS = Math.min(65, hinted ? Number(hinted) + 1 : 10 * a);
        await new Promise((r) => setTimeout(r, waitS * 1000));
      }
    }
  }

  async turn(messages: ChatMessage[], tools: ToolSpec[], onText: (d: string) => void): Promise<LlmTurn> {
    const stream = (await this.open({
      model: this.model, messages, tools, tool_choice: 'auto', temperature: 0.2,
      stream: true, stream_options: { include_usage: true },
    })) as unknown as AsyncIterable<any>;
    let text = '';
    const calls: Record<number, ToolCall> = {};
    let nextIndex = 0;
    let usage: Usage | null = null;
    for await (const chunk of stream) {
      if (chunk.usage) usage = { input_tokens: chunk.usage.prompt_tokens ?? 0, output_tokens: chunk.usage.completion_tokens ?? 0, estimated: false };
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) { text += delta.content; onText(delta.content); }
      for (const tc of (delta.tool_calls ?? []) as any[]) {
        // Gemini's OpenAI-compatible stream omits `index` and sends each call whole, with its own id.
        // Without an index, a new id starts a new call; otherwise continue the last one.
        let i: number;
        if (typeof tc.index === 'number') i = tc.index;
        else {
          const last = nextIndex - 1;
          i = last < 0 || (tc.id && calls[last].id !== tc.id) ? nextIndex : last;
        }
        if (!calls[i]) { calls[i] = { id: tc.id ?? `call_${i}_${Date.now()}`, type: 'function', function: { name: '', arguments: '' } }; nextIndex = Math.max(nextIndex, i + 1); }
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].function.name += tc.function.name;
        if (tc.function?.arguments) calls[i].function.arguments += tc.function.arguments;
        if (tc.extra_content) calls[i].extra_content = tc.extra_content;
      }
    }
    const tool_calls = Object.values(calls).filter((c) => c.function.name);
    return {
      text, tool_calls,
      usage: usage ?? { input_tokens: estimate(JSON.stringify(messages) + JSON.stringify(tools)), output_tokens: estimate(text + JSON.stringify(tool_calls)), estimated: true },
    };
  }
}

export function costUsd(u: { input_tokens: number; output_tokens: number }) {
  return (u.input_tokens * config.llm.priceInPerM + u.output_tokens * config.llm.priceOutPerM) / 1e6;
}
