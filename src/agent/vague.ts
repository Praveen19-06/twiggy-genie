/**
 * True when a message asks for food without saying anything about which food ("something nice", "order food",
 * "kuch accha khila do"). Genie's runtime then blocks cart changes for that turn, so the model has to ask
 * instead of guessing.
 *
 * Deliberately narrow: every word must be filler. One word of content (a dish, cuisine, meal, taste, price,
 * number, "usual", "surprise me") makes it false, and the model decides as usual.
 */
const FILLER = new Set((
  'a an the i im am me my we us you can could will would please pls hi hey hello genie to for of now today right some just really very so is '
  + 'want need like get give order buy bring send find show have eat eating feel feeling something anything food meal stuff thing dish '
  + 'nice good great tasty yummy delicious best hungry starving '
  + 'kuch kuchh accha acha achha badhiya khana khaana khane ko ka ki hai hain ho mujhe mera bhook bhookh lagi lag rahi do de dena dedo khila khilao mangwa mangao chahiye karo kar yaar bhai zara'
).split(' '));
const WANTS_FOOD = /\b(something|anything|food|meal|dish|eat|hungry|starving|order|kuch+h?|kha+na|khane|khila|khilao|bhook+h?)\b/;

export function namesNoFood(text: string): boolean {
  const t = text.toLowerCase().replace(/['’]/g, '');
  if (/[^\x00-\x7f]/.test(t.replace(/[\p{P}\p{S}]/gu, ''))) return false; // other scripts: leave it to the model
  const words = t.match(/[a-z0-9]+/g) ?? [];
  return words.length > 0 && WANTS_FOOD.test(t) && words.every((w) => FILLER.has(w));
}
