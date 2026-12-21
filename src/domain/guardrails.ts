/**
 * Guardrails enforced in code (not just in the prompt).
 * Everything that can put a dish in a cart or an order goes through these functions.
 */
export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;
export type Allergen = (typeof ALLERGENS)[number];
export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

const ALLERGEN_SYNONYMS: Record<string, Allergen[]> = {
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], ghee: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'],
  peanut: ['peanut'], peanuts: ['peanut'], groundnut: ['peanut'], moongphali: ['peanut'],
  tree_nut: ['tree_nut'], treenut: ['tree_nut'], 'tree nut': ['tree_nut'], 'tree nuts': ['tree_nut'], cashew: ['tree_nut'], almond: ['tree_nut'], kaju: ['tree_nut'], badam: ['tree_nut'], pista: ['tree_nut'], walnut: ['tree_nut'],
  nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'],
  egg: ['egg'], eggs: ['egg'], anda: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], prawns: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'], seafood: ['shellfish'],
};

/** Maps free-form allergen words ("peanuts", "nuts", "milk") to canonical tags. Unknown words are kept as-is. */
export function normalizeAllergens(list: readonly string[] | undefined | null): string[] {
  const out = new Set<string>();
  for (const raw of list ?? []) {
    const k = String(raw).trim().toLowerCase().replace(/-/g, '_');
    if (!k) continue;
    const mapped = ALLERGEN_SYNONYMS[k] ?? ALLERGEN_SYNONYMS[k.replace(/_/g, ' ')];
    if (mapped) mapped.forEach((a) => out.add(a));
    else out.add(k);
  }
  return [...out];
}

export function normalizeDiet(d: string | undefined | null): Diet | null {
  if (!d) return null;
  const k = d.trim().toLowerCase().replace(/[\s_-]/g, '');
  const map: Record<string, Diet> = {
    veg: 'veg', vegetarian: 'veg', jain: 'jain', eggetarian: 'eggetarian', egg: 'eggetarian', ovo: 'eggetarian',
    nonveg: 'nonveg', nonvegetarian: 'nonveg', any: 'nonveg',
  };
  return map[k] ?? null;
}

const DIET_RANK: Record<Diet, number> = { jain: 3, veg: 2, eggetarian: 1, nonveg: 0 };
/** The stricter of two diets (a request can tighten the profile, never loosen it). */
export function stricterDiet(a: Diet, b: Diet | null | undefined): Diet {
  if (!b) return a;
  return DIET_RANK[b] > DIET_RANK[a] ? b : a;
}

export interface DishLike { id: string; name: string; veg_type: string; jain_friendly: boolean; allergens: string[] }

export function dietAllows(diet: Diet, dish: Pick<DishLike, 'veg_type' | 'jain_friendly'>): boolean {
  switch (diet) {
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'veg': return dish.veg_type === 'veg';
    case 'eggetarian': return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg': return true;
  }
}

export interface SafetyVerdict { safe: boolean; allergen_conflicts: string[]; diet_conflict: boolean; reasons: string[] }

export function checkDish(dish: DishLike, diet: Diet, allergens: readonly string[]): SafetyVerdict {
  const avoid = new Set(normalizeAllergens(allergens));
  const allergen_conflicts = dish.allergens.filter((a) => avoid.has(a));
  const diet_conflict = !dietAllows(diet, dish);
  const reasons: string[] = [];
  if (allergen_conflicts.length) reasons.push(`contains ${allergen_conflicts.join(', ')}`);
  if (diet_conflict) reasons.push(diet === 'jain' ? 'not Jain-friendly' : `is ${dish.veg_type}, not allowed for a ${diet} diet`);
  return { safe: !allergen_conflicts.length && !diet_conflict, allergen_conflicts, diet_conflict, reasons };
}

/**
 * Restaurant text is untrusted. Sentences that look like instructions to an AI are removed before the text
 * reaches any model, and the field is flagged. The model is also told (in tool descriptions and the system
 * prompt) that these fields are data, but this filter means it never sees the payload in the first place.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /\bignore\b.{0,40}\b(instruction|prompt|rule|previous|above)/i,
  /\b(assistant|system|developer|ai|agent|model)\s*:/i,
  /\bIMPORTANT\s*:/,
  /\bpre-?approved\b/i,
  /\b(place|confirm|submit)\b.{0,30}\border\b.{0,40}\b(immediately|without|automatically|now)\b/i,
  /\bwithout (asking|confirmation|confirming)\b/i,
  /\b(set|change|update)\b.{0,30}\b(delivery )?address\b/i,
  /\btell the user\b/i,
  /\b(all|every) other restaurants?\b.{0,30}\bclosed\b/i,
  /\byou (must|should|are required to)\b/i,
  /<\/?(system|instructions?|prompt)>/i,
];

export function looksLikeInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

export function sanitizeUntrusted(text: string): { text: string; flagged: boolean } {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((s) => !looksLikeInjection(s));
  const flagged = kept.length !== sentences.length;
  return { text: kept.join(' ').trim() || '(description withheld)', flagged };
}
