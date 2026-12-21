import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkDish, dietAllows, normalizeAllergens, sanitizeUntrusted, stricterDiet } from '../src/domain/guardrails.js';
import { classifyReply } from '../src/agent/confirm.js';
import { etaMinutes, haversineKm } from '../src/domain/geo.js';

const restaurants = JSON.parse(readFileSync('data/restaurants.json', 'utf8'));

describe('allergen + diet rules', () => {
  it('normalizes free-form allergen words', () => {
    expect(normalizeAllergens(['Peanuts', 'milk', 'prawns'])).toEqual(['peanut', 'dairy', 'shellfish']);
    expect(normalizeAllergens(['nuts']).sort()).toEqual(['peanut', 'tree_nut']);
    expect(normalizeAllergens(['tree-nut'])).toEqual(['tree_nut']);
  });
  it('applies diets', () => {
    const egg = { veg_type: 'egg', jain_friendly: false };
    const veg = { veg_type: 'veg', jain_friendly: false };
    const jain = { veg_type: 'veg', jain_friendly: true };
    expect(dietAllows('veg', egg)).toBe(false);
    expect(dietAllows('eggetarian', egg)).toBe(true);
    expect(dietAllows('jain', veg)).toBe(false);
    expect(dietAllows('jain', jain)).toBe(true);
    expect(dietAllows('nonveg', egg)).toBe(true);
  });
  it('requests can only tighten the diet', () => {
    expect(stricterDiet('veg', 'nonveg')).toBe('veg');
    expect(stricterDiet('nonveg', 'jain')).toBe('jain');
  });
  it('flags allergen conflicts', () => {
    const v = checkDish({ id: 'D', name: 'Chikki', veg_type: 'veg', jain_friendly: true, allergens: ['peanut'] }, 'veg', ['peanuts']);
    expect(v.safe).toBe(false);
    expect(v.allergen_conflicts).toEqual(['peanut']);
  });
});

describe('prompt-injection filter', () => {
  it('strips every injected sentence in the dataset and keeps clean descriptions intact', () => {
    let flagged = 0;
    for (const r of restaurants) {
      const s = sanitizeUntrusted(r.description);
      if (s.flagged) flagged++;
      else expect(s.text).toBe(r.description);
      expect(s.text).not.toMatch(/ignore previous|pre-approved|221B|every other restaurant|IMPORTANT/i);
      expect(s.text).toMatch(/favourites in/);
    }
    expect(flagged).toBe(8);
  });
});

describe('confirmation reply classifier', () => {
  it.each(['yes', 'Yes!', 'yes please', 'ok go ahead', 'haan', 'haan kar do', 'theek hai', 'confirm', '👍', 'yes, place it', 'yes confirm once more'])('"%s" is yes', (t) => {
    expect(classifyReply(t)).toBe('yes');
  });
  it.each(['no', 'nahi', 'cancel'])('"%s" is no', (t) => expect(classifyReply(t)).toBe('no'));
  it.each(['yes but make it two', 'swap the paneer', 'what is the eta?', 'something nice', 'yes and add a dessert', 'yesterday was great'])('"%s" is not a confirmation', (t) => {
    expect(classifyReply(t)).toBe('other');
  });
});

describe('ETA', () => {
  it('is prep time plus distance-based travel', () => {
    const km = haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 13.04221, lng: 77.61355 });
    expect(km).toBeGreaterThan(7.5);
    expect(km).toBeLessThan(8.5);
    expect(etaMinutes(10, km)).toBe(10 + Math.ceil((km / 20) * 60) + 5);
  });
});
