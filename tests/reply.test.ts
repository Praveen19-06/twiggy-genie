import { describe, expect, it } from 'vitest';
import { looksCutOff, swapKeepsPortions } from '../src/agent/reply.js';

describe('swapKeepsPortions', () => {
  it.each(['swap the paneer for something less spicy', 'replace it with a dosa', 'isko badal do', 'paneer ki jagah kuch aur'])('yes: %s', (t) => expect(swapKeepsPortions(t)).toBe(true));
  it.each(['swap it for one naan', 'change it to 3', 'make it two', 'yes', 'remove the dosa', 'something spicy'])('no: %s', (t) => expect(swapKeepsPortions(t)).toBe(false));
});
describe('looksCutOff', () => {
  it.each(['Options:\n\n1', 'Options:\n1.', 'Options:\n-', 'Here are some options:', 'Dosa, idli,'])('cut off: %j', (t) => expect(looksCutOff(t)).toBe(true));
  it.each(['Shall I place this order?', 'Total: ₹341', 'ETA ~62 min to T. Nagar, Chennai', 'Order placed', 'Spice level 1', '', '**Total:** ₹92'])('complete: %j', (t) => expect(looksCutOff(t)).toBe(false));
});
