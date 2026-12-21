import { describe, it, expect } from 'vitest';
import { statedBudget } from '../src/agent/budget.js';

describe('statedBudget', () => {
  it.each([
    ['order something spicy under 300 that arrives in 30 minutes', 300],
    ['a dessert under 150', 150],
    ['a vegetarian dinner without dairy under ₹350', 350],
    ['below rs 500 please', 500],
    ['budget is 400', 400],
    ['kuch bhi 250 tak', 250],
    ['500 rupees ke andar', 500],
    ['up to ₹1200', 1200],
  ])('%s -> %s', (text, want) => expect(statedBudget(text)).toBe(want));

  it.each([
    'something that arrives under 30 minutes',
    'chicken biryani for two',
    'order 10 paneer biryanis for the office',
    'under 200 each for 3 people',
    'make it two',
  ])('no whole-order budget in: %s', (text) => expect(statedBudget(text)).toBeUndefined());
});
