/** Small deterministic checks on chat text, used by Genie's runtime (src/agent/genie.ts). */

const SWAP = /\b(swap|replace|change|switch|instead of|badal\w*|ki jagah)\b/i;
const NEW_AMOUNT = /\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|single|half|double|fewer|remove|cancel|ek|teen|char|paanch|aadha)\b/i;

/** "Swap the paneer for something less spicy": a swap that names no new amount, so the number of portions stays the same. */
export const swapKeepsPortions = (text: string) => SWAP.test(text) && !NEW_AMOUNT.test(text);

/** Models sometimes stop early. A reply that ends on a bare list marker, a colon or a comma isn't finished. */
export const looksCutOff = (text: string) => /(?:(?:^|\n)\s*(?:\d{1,2}[.)]?|[-*•])|[:,])\s*$/.test(text);
