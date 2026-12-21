/**
 * Deterministic reading of the user's reply to an order preview. Deliberately strict: anything that
 * isn't a plain yes (e.g. "yes but make it two") is NOT a confirmation, so the agent has to re-preview.
 * Covers English and Hinglish.
 */
const YES_PHRASES = [
  'yes', 'yeah', 'yea', 'yep', 'yup', 'ya', 'y', 'sure', 'ok', 'okay', 'k', 'confirm', 'confirmed', 'i confirm', 'go ahead', 'go for it',
  'place it', 'place the order', 'place order', 'order it', 'do it', 'proceed', 'correct', 'right', 'looks good', 'sounds good', 'perfect', 'done',
  'haan', 'han', 'haa', 'ha', 'haanji', 'haan ji', 'ji', 'ji haan', 'theek hai', 'thik hai', 'thik h', 'theek h', 'kar do', 'kardo', 'order kar do',
  'order kardo', 'chalega', 'chalo', 'bilkul', 'pakka', 'confirm karo', 'confirm kar do', 'haan kar do', 'haan order kar do', 'yes please', 'yes confirm',
];
const FILLER = new Set(['please', 'pls', 'plz', 'yes', 'ji', 'bhai', 'boss', 'thanks', 'thank', 'you', 'go', 'ahead', 'it', 'the', 'order', 'now', 'again', 'i', 'am', 'sure', 'once', 'more', 'both', 'times', 'definitely', 'really', 'and', 'na', 'abhi']);
const NO_WORDS = /\b(no|nope|nah|nahi|nahin|na+h|cancel|stop|wait|hold|don'?t|dont|mat|ruko|change|instead|but|swap|remove|add|make|less|another|different)\b/i;

export type ReplyKind = 'yes' | 'no' | 'other';

export function classifyReply(text: string): ReplyKind {
  const t = text.toLowerCase().replace(/[\u{1F44D}\u{2705}\u{1F44C}]/gu, ' yes ').replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'other';
  const words = t.split(' ');
  if (NO_WORDS.test(t)) {
    // "no", "nahi", "cancel" etc. A clear negative when short; otherwise it's a modification request.
    return words.length <= 4 && /\b(no|nope|nah|nahi|nahin|cancel|stop|mat|don'?t)\b/.test(t) ? 'no' : 'other';
  }
  if (words.length > 8) return 'other';
  let rest = ` ${t} `;
  for (const p of [...YES_PHRASES].sort((a, b) => b.length - a.length)) rest = rest.split(` ${p} `).join(' # ');
  if (!rest.includes('#')) return 'other';
  const leftover = rest.replace(/#/g, ' ').split(/\s+/).filter((w) => w && !FILLER.has(w));
  return leftover.length === 0 ? 'yes' : 'other';
}
