import { describe, it, expect } from 'vitest';
import { OpenAICompatLlm } from '../src/agent/llm.js';

function fakeStream(chunks: any[]) {
  const llm = new OpenAICompatLlm('test-model', 'test-key', 'http://unused');
  (llm as any).client = { chat: { completions: { create: async () => (async function* () { yield* chunks; })() } } };
  return llm;
}

describe('OpenAICompatLlm stream parsing', () => {
  it('keeps Gemini thought signatures and splits index-less parallel calls by id', async () => {
    const sig = (s: string) => ({ google: { thought_signature: s } });
    const llm = fakeStream([
      { choices: [{ delta: { tool_calls: [
        { id: 'a', type: 'function', function: { name: 'search_dishes', arguments: '{"query":"biryani"}' }, extra_content: sig('SIG_A') },
        { id: 'b', type: 'function', function: { name: 'view_cart', arguments: '{}' } },
      ] } }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } },
    ]);
    const turn = await llm.turn([{ role: 'user', content: 'hi' }], [], () => {});
    expect(turn.tool_calls).toEqual([
      { id: 'a', type: 'function', function: { name: 'search_dishes', arguments: '{"query":"biryani"}' }, extra_content: sig('SIG_A') },
      { id: 'b', type: 'function', function: { name: 'view_cart', arguments: '{}' } },
    ]);
    expect(turn.usage).toEqual({ input_tokens: 10, output_tokens: 5, estimated: false });
  });

  it('still joins OpenAI-style indexed argument fragments', async () => {
    const llm = fakeStream([
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'x', function: { name: 'get_menu', arguments: '{"restaurant_id":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"R001"}' } }] } }] },
    ]);
    const turn = await llm.turn([{ role: 'user', content: 'hi' }], [], () => {});
    expect(turn.tool_calls).toHaveLength(1);
    expect(turn.tool_calls[0].function).toEqual({ name: 'get_menu', arguments: '{"restaurant_id":"R001"}' });
  });

  it('retries a per-minute rate limit after the hinted delay, but fails fast on a daily quota', async () => {
    const llm = new OpenAICompatLlm('test-model', 'test-key', 'http://unused');
    let calls = 0;
    const errs = [{ status: 429, message: '429 Quota exceeded ... PerMinute ... Please retry in 0.01s.' }];
    (llm as any).client = { chat: { completions: { create: async () => {
      calls++;
      const e = errs.shift(); if (e) throw e;
      return (async function* () { yield { choices: [{ delta: { content: 'ok' } }] }; })();
    } } } };
    expect((await llm.turn([{ role: 'user', content: 'hi' }], [], () => {})).text).toBe('ok');
    expect(calls).toBe(2);

    calls = 0;
    errs.push({ status: 429, message: '429 Quota exceeded quotaId GenerateRequestsPerDayPerProjectPerModel-FreeTier. Please retry in 0.01s.' });
    await expect(llm.turn([{ role: 'user', content: 'hi' }], [], () => {})).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(1);
  });
});
