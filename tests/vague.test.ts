import { describe, it, expect } from 'vitest';
import { namesNoFood } from '../src/agent/vague.js';
import intents from '../data/intents.json' with { type: 'json' };

describe('namesNoFood', () => {
  it.each(['something nice', 'Order food', "I'm hungry!", 'get me something good please', 'kuch accha khila do', 'bhook lagi hai'])(
    'vague: %s', (t) => expect(namesNoFood(t)).toBe(true));
  it.each(['something spicy', 'a dessert under 150', 'mera usual order kar do', 'surprise me', 'you pick', 'light lunch', 'order from Dosa Co 25', 'make it two', 'yes', 'hello', 'कुछ अच्छा', 'something nice under 300', 'order D0001'])(
    'not vague: %s', (t) => expect(namesNoFood(t)).toBe(false));
  it('never flags a sample intent that should be acted on', () => {
    for (const i of intents as { text: string; expect: Record<string, unknown> }[]) if (!i.expect.asks_clarifying_question) expect(namesNoFood(i.text), i.text).toBe(false);
  });
});
