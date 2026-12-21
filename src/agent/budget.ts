/**
 * Deterministic reading of a whole-order budget the user states in chat ("under 300", "below ₹500",
 * "500 tak", "budget is 400"). Genie's runtime remembers it and passes it as max_total on every
 * add_to_cart / preview_order, so the model cannot drop it on a later turn ("you pick" after "under 150").
 *
 * Deliberately conservative: durations ("under 30 minutes") and per-person amounts ("200 each") are
 * not whole-order budgets and return undefined; the prompt still tells the model to handle those.
 */
const AMOUNT = String.raw`(?:rs\.?|inr|₹|rupees?)?\s*(\d{2,6})(?:\s*(?:rs\.?|rupees?|₹|\/-))?`;
const BEFORE = new RegExp(String.raw`\b(?:under|below|within|less than|max(?:imum)?|at most|upto|up to|budget(?:\s+(?:of|is))?|not more than|no more than)\s*` + AMOUNT, 'gi');
const AFTER = new RegExp(String.raw`(?:rs\.?|inr|₹)?\s*(\d{2,6})\s*(?:rs\.?|rupees?|₹)?\s*(?:tak|ke andar|ke under|se kam|or less|max)\b`, 'gi');
const NOT_MONEY = /^\s*(?:min(?:ute)?s?|mins?|minutes?|hrs?|hours?|km|kms|people|persons?|items?|plates?|pcs|pieces)\b/i;
const PER_PERSON = /^\s*(?:each|per\s*(?:person|head|plate|pax)|a\s*head|apiece)\b/i;

export function statedBudget(text: string): number | undefined {
  let found: number | undefined;
  for (const re of [BEFORE, AFTER]) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text)); ) {
      const rest = text.slice(m.index + m[0].length);
      if (NOT_MONEY.test(rest) || PER_PERSON.test(rest)) continue;
      const n = Number(m[1]);
      if (n >= 20) found = found === undefined ? n : Math.min(found, n);
    }
  }
  return found;
}
