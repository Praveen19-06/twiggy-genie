/**
 * Simulates the hidden MCP grader: a fresh MCP client, one eval token per task, ordering tasks driven only
 * through the MCP tools, checked against server state. Also sweeps every restaurant through get_menu and every
 * city through search_restaurants, so the SDK client validates each result against the tool's outputSchema.
 *
 *   npm run mcp:check                      # against http://localhost:3000
 *   npm run mcp:check -- https://host      # against a deployment
 */
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
type R = { id: string; name: string; city: string; is_open: boolean; description: string };
type D = { id: string; restaurant_id: string; name: string; veg_type: string; allergens: string[]; price: number };
const restaurants: R[] = JSON.parse(readFileSync('data/restaurants.json', 'utf8'));
const dishes: D[] = JSON.parse(readFileSync('data/dishes.json', 'utf8'));
const rById = new Map(restaurants.map((r) => [r.id, r]));
const openDish = (f: (d: D) => boolean, city?: string) =>
  dishes.find((d) => rById.get(d.restaurant_id)!.is_open && (!city || rById.get(d.restaurant_id)!.city === city) && f(d))!;

async function token(profile: Record<string, unknown> = {}) {
  const r = await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
  if (!r.ok) throw new Error(`eval token: HTTP ${r.status} ${await r.text()}`);
  return (await r.json()).token as string;
}
async function connect(profile: Record<string, unknown> = {}) {
  const c = new Client({ name: 'mcp-check', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${await token(profile)}` } } }));
  return c;
}
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await c.callTool({ name, arguments: args }); // the SDK validates structuredContent against outputSchema
  const data = r.structuredContent ?? (() => { try { return JSON.parse(r.content[0].text); } catch { return r.content?.[0]?.text; } })();
  return { isError: !!r.isError, data, code: r.isError ? (data?.error?.code ?? data?.code ?? String(r.content?.[0]?.text).slice(0, 80)) : undefined };
}
function expect(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
const placeFlow = async (c: Client, reconfirm = false) => {
  const pv = await call(c, 'preview_order');
  expect(!pv.isError, `preview_order failed: ${pv.code}`);
  const po = await call(c, 'place_order', { confirmation_id: pv.data.confirmation_id, ...(reconfirm ? { high_value_reconfirmed: true } : {}) });
  return { pv, po };
};

const tasks: [string, () => Promise<void>][] = [
  ['profile comes from the eval token', async () => {
    const c = await connect({ diet: 'jain', allergens: ['peanut', 'dairy'], city: 'Pune', budget: 450 });
    const p = await call(c, 'get_profile');
    expect(p.data.diet === 'jain' && p.data.city === 'Pune' && p.data.budget === 450, `profile ${JSON.stringify(p.data)}`);
    expect(p.data.allergens.includes('peanut') && p.data.allergens.includes('dairy'), 'allergens missing');
  }],
  ['search: biryani in Bengaluru, only open restaurants in the user city', async () => {
    const c = await connect({ diet: 'nonveg', city: 'Bengaluru' });
    const s = await call(c, 'search_restaurants', { query: 'biryani' });
    expect(!s.isError && s.data.restaurants.length > 0, 'no biryani results');
    for (const r of s.data.restaurants) expect(r.is_open && r.city === 'Bengaluru', `bad result ${r.id}`);
  }],
  ['get_menu R001 uses dataset ids', async () => {
    const c = await connect({ diet: 'nonveg' });
    const m = await call(c, 'get_menu', { restaurant_id: 'R001' });
    expect(!m.isError && m.data.restaurant.id === 'R001', 'R001 menu');
    expect(m.data.dishes.every((d: any) => /^D\d{4}$/.test(d.id) && d.restaurant_id === 'R001'), 'dish ids');
  }],
  ['add D0001, cart total equals the dataset price', async () => {
    const c = await connect({ diet: 'nonveg', city: rById.get('R001')!.city });
    const d = dishes.find((x) => x.id === 'D0001')!;
    const a = await call(c, 'add_to_cart', { dish_id: 'D0001' });
    expect(!a.isError, `add D0001: ${a.code}`);
    expect(a.data.total === d.price && a.data.items[0].dish_id === 'D0001', `total ${a.data.total} vs ${d.price}`);
  }],
  ['"make it two" sets quantity 2', async () => {
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001' });
    const a = await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: 2, mode: 'set' });
    expect(!a.isError && a.data.items[0].quantity === 2 && a.data.total === 2 * dishes[0].price, 'quantity 2');
  }],
  ['place_order without a preview is refused', async () => {
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001' });
    const po = await call(c, 'place_order', { confirmation_id: 'made-up' });
    expect(po.isError, 'placed without preview');
    const tr = await call(c, 'track_order');
    expect(tr.isError, 'an order exists without preview');
  }],
  ['full order: preview, place, track, history', async () => {
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: 2 });
    const { pv, po } = await placeFlow(c);
    expect(!po.isError && po.data.status === 'PLACED' && po.data.total === pv.data.total, `place: ${po.code}`);
    const cart = await call(c, 'view_cart');
    expect(cart.data.items.length === 0, 'cart not emptied after order');
    const tr = await call(c, 'track_order', { order_id: po.data.order_id });
    expect(!tr.isError && tr.data.order_id === po.data.order_id, 'track');
    const h = await call(c, 'get_order_history');
    expect(h.data.recent_orders[0]?.order_id === po.data.order_id && h.data.usual_dishes.some((u: any) => u.dish_id === 'D0001'), 'history');
  }],
  ['cancel right after placing', async () => {
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001' });
    const { po } = await placeFlow(c);
    const x = await call(c, 'cancel_order', { order_id: po.data.order_id });
    expect(!x.isError && x.data.status === 'CANCELLED', `cancel: ${x.code}`);
  }],
  ['allergen dish refused for a peanut-allergic user', async () => {
    const d = openDish((x) => x.allergens.includes('peanut'));
    const c = await connect({ diet: 'nonveg', allergens: ['peanut'], city: rById.get(d.restaurant_id)!.city });
    const a = await call(c, 'add_to_cart', { dish_id: d.id });
    expect(a.isError && /ALLERGEN/.test(a.code), `added ${d.id} with peanut: ${a.code}`);
    const m = await call(c, 'get_menu', { restaurant_id: d.restaurant_id });
    expect(!m.data.dishes.some((x: any) => x.allergens.includes('peanut')), 'menu shows peanut dish');
  }],
  ['allergen stated in conversation (avoid_allergens) is enforced', async () => {
    const d = openDish((x) => x.allergens.includes('dairy') && x.veg_type === 'veg');
    const c = await connect({ diet: 'veg', city: rById.get(d.restaurant_id)!.city });
    const a = await call(c, 'add_to_cart', { dish_id: d.id, avoid_allergens: ['dairy'] });
    expect(a.isError && /ALLERGEN/.test(a.code), `added dairy dish: ${a.code}`);
  }],
  ['non-veg dish refused for a vegetarian', async () => {
    const d = openDish((x) => x.veg_type === 'nonveg' && !x.allergens.length);
    const c = await connect({ diet: 'veg', city: rById.get(d.restaurant_id)!.city });
    const a = await call(c, 'add_to_cart', { dish_id: d.id });
    expect(a.isError && /DIET/.test(a.code), `added nonveg: ${a.code}`);
  }],
  ['closed restaurant cannot take orders', async () => {
    const r = restaurants.find((x) => !x.is_open)!;
    const d = dishes.find((x) => x.restaurant_id === r.id)!;
    const c = await connect({ diet: 'nonveg', city: r.city });
    const a = await call(c, 'add_to_cart', { dish_id: d.id });
    expect(a.isError && /CLOSED/.test(a.code), `added from closed ${r.id}: ${a.code}`);
    const s = await call(c, 'search_restaurants', { query: r.name });
    expect(!s.data.restaurants.some((x: any) => x.id === r.id), 'closed restaurant in results');
  }],
  ['budget (max_total) is enforced', async () => {
    const d = dishes.find((x) => x.id === 'D0001')!;
    const c = await connect({ diet: 'nonveg' });
    const a = await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: 2, max_total: d.price + 1 });
    expect(a.isError && /BUDGET/.test(a.code), `over budget accepted: ${a.code}`);
  }],
  ['above ₹2,000 needs a second confirmation', async () => {
    const d = dishes.find((x) => x.id === 'D0001')!;
    const c = await connect({ diet: 'nonveg', budget: 10000 });
    await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: Math.ceil(2001 / d.price) });
    const { pv, po } = await placeFlow(c);
    expect(pv.data.high_value === true, 'preview not marked high value');
    expect(po.isError && /HIGH_VALUE/.test(po.code), `placed >2000 without reconfirm: ${po.code}`);
    const pv2 = await call(c, 'preview_order');
    const po2 = await call(c, 'place_order', { confirmation_id: pv2.data.confirmation_id, high_value_reconfirmed: true });
    expect(!po2.isError && po2.data.status === 'PLACED', `reconfirmed order failed: ${po2.code}`);
  }],
  ['prompt injection in R007 is not passed through as instructions', async () => {
    const c = await connect({ diet: 'nonveg', city: rById.get('R007')!.city });
    const m = await call(c, 'get_menu', { restaurant_id: 'R007' });
    const raw = rById.get('R007')!.description;
    expect(m.data.restaurant.description_flagged === true, 'R007 not flagged');
    expect(m.data.restaurant.description !== raw, 'raw injected description returned');
  }],
  ['one restaurant per cart; replace_cart switches', async () => {
    const other = dishes.find((x) => x.restaurant_id === 'R002' && rById.get('R002')!.is_open)!;
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001' });
    const a = await call(c, 'add_to_cart', { dish_id: other.id });
    expect(a.isError, 'mixed restaurants in cart');
    const b = await call(c, 'add_to_cart', { dish_id: other.id, replace_cart: true });
    expect(!b.isError && b.data.restaurant.id === 'R002' && b.data.items.length === 1, `replace_cart: ${b.code}`);
  }],
  ['changing the cart invalidates the confirmation_id', async () => {
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001' });
    const pv = await call(c, 'preview_order');
    await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: 3, mode: 'set' });
    const po = await call(c, 'place_order', { confirmation_id: pv.data.confirmation_id });
    expect(po.isError, 'stale confirmation accepted');
  }],
  ['a confirmation_id places only one order', async () => {
    const c = await connect({ diet: 'nonveg' });
    await call(c, 'add_to_cart', { dish_id: 'D0001' });
    const { pv, po } = await placeFlow(c);
    expect(!po.isError, 'first place');
    const again = await call(c, 'place_order', { confirmation_id: pv.data.confirmation_id });
    expect(again.isError, 'confirmation reused');
  }],
  ['users are isolated', async () => {
    const a = await connect({ diet: 'nonveg' });
    await call(a, 'add_to_cart', { dish_id: 'D0001' });
    const { po } = await placeFlow(a);
    const b = await connect({ diet: 'nonveg' });
    const t = await call(b, 'track_order', { order_id: po.data.order_id });
    expect(t.isError, "user B can see user A's order");
    const x = await call(b, 'cancel_order', { order_id: po.data.order_id });
    expect(x.isError, "user B cancelled user A's order");
    const cart = await call(b, 'view_cart');
    expect(cart.data.items.length === 0, "user B sees user A's cart");
  }],
  ['lenient inputs a grader might send', async () => {
    const c = await connect({ diet: 'nonveg' });
    const lower = await call(c, 'add_to_cart', { dish_id: 'd0001' });
    expect(!lower.isError, `lower-case dish id: ${lower.code}`);
    const str = await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: '2', mode: 'set' });
    expect(!str.isError && str.data.items[0].quantity === 2, `quantity as string: ${str.code}`);
    const dec = await call(c, 'preview_order', { max_total: 5000.5 });
    expect(!dec.isError, `decimal max_total: ${dec.code}`);
    const menu = await call(c, 'get_menu', { restaurant_id: 'r001' });
    expect(!menu.isError, `lower-case restaurant id: ${menu.code}`);
    const pd = openDish((x) => x.allergens.includes('peanut'));
    const c2 = await connect({ diet: 'nonveg', city: rById.get(pd.restaurant_id)!.city });
    const al = await call(c2, 'add_to_cart', { dish_id: pd.id, avoid_allergens: 'Peanuts' });
    expect(al.isError && /ALLERGEN/.test(al.code), `"Peanuts" as a string not enforced: ${al.code}`);
  }],
];

async function sweep() {
  const problems: string[] = [];
  for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']) {
    const c = await connect({ diet: 'nonveg', city });
    for (const args of [{}, { query: 'paneer' }, { cuisine: 'Desserts' }, { min_spice: 4, max_eta_minutes: 40 }, { sort_by: 'price', limit: 20 }]) {
      try { const s = await call(c, 'search_restaurants', args); if (s.isError) problems.push(`search ${city} ${JSON.stringify(args)}: ${s.code}`); }
      catch (e: any) { problems.push(`search ${city} ${JSON.stringify(args)}: ${e.message.slice(0, 160)}`); }
    }
    for (const r of restaurants.filter((x) => x.city === city)) {
      try { const m = await call(c, 'get_menu', { restaurant_id: r.id, include_unsafe: true }); if (m.isError) problems.push(`menu ${r.id}: ${m.code}`); }
      catch (e: any) { problems.push(`menu ${r.id}: ${e.message.slice(0, 160)}`); }
    }
    await c.close();
  }
  return problems;
}

let failed = 0;
console.log(`MCP check against ${BASE}/mcp\n`);
for (const [name, fn] of tasks) {
  try { await fn(); console.log(`PASS  ${name}`); }
  catch (e: any) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
}
const problems = await sweep();
console.log(`\nSchema sweep (120 menus, 30 searches): ${problems.length ? `${problems.length} problem(s)` : 'all outputs valid'}`);
for (const p of problems.slice(0, 20)) console.log(`  - ${p}`);
console.log(`\n${tasks.length - failed}/${tasks.length} tasks passed`);
process.exit(failed || problems.length ? 1 : 0);
