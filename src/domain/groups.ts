import { randomBytes } from 'node:crypto';
import { pool, q, tx, type Db } from '../db/pool.js';
import { TwiggyError } from './errors.js';
import { catalog, getDish, getMenu, getRestaurant } from './catalog.js';
import { checkDish, normalizeAllergens, normalizeDiet } from './guardrails.js';
import { addToCart, lockCart, viewCart } from './orders.js';
import { sha256, userById, type User } from './users.js';

/**
 * Group orders: the host shares a link, friends add dishes to the host's cart.
 *
 * A friend can only add dishes and take back their own. They cannot preview, order, or see the host's address,
 * allergies or budget. Every dish goes through the same addToCart as the host's own, so the host's guardrails
 * hold, and a dish added after a preview makes that confirmation id useless (CART_CHANGED).
 * Friends' names are shown on web pages only. They are never put in a tool result, so no model reads them.
 */
const HOURS_OPEN = 3;
const MAX_PORTIONS_PER_GUEST = 20;

interface GroupRow { code: string; host_id: string; restaurant_id: string; expires_at: Date }
interface ShareRow { guest_key: string; guest_name: string; dish_id: string; quantity: number }
export interface GuestInput { guest_key?: unknown; name?: unknown; dish_id?: unknown; quantity?: unknown; diet?: unknown; avoid_allergens?: unknown }

const ENDED = 'This group order has ended. Ask your friend for a new link.';

async function openGroup(code: string, db: Db = pool): Promise<GroupRow> {
  const [g] = await q<GroupRow>(`SELECT * FROM group_orders WHERE code=$1 AND closed_at IS NULL AND expires_at > now()`, [code], db);
  if (!g) throw new TwiggyError('NOT_FOUND', ENDED);
  return g;
}

function guestKey(v: unknown) {
  const k = String(v ?? '');
  if (k.length < 16 || k.length > 100) throw new TwiggyError('BAD_REQUEST', 'guest_key must be 16 to 100 characters');
  return sha256(k);
}

/** Friends' shares of dishes that are still in the cart (the host may have removed some). */
const shares = (g: GroupRow, db: Db = pool) => q<ShareRow>(
  `SELECT gi.* FROM group_items gi JOIN cart_items ci ON ci.user_id=$2 AND ci.dish_id=gi.dish_id WHERE gi.code=$1 ORDER BY gi.guest_name`, [g.code, g.host_id], db);

async function friendsOf(g: GroupRow) {
  const c = await catalog();
  const by = new Map<string, { name: string; items: { name: string; quantity: number }[] }>();
  for (const s of await shares(g)) {
    const f = by.get(s.guest_key) ?? { name: s.guest_name, items: [] };
    f.items.push({ name: c.dishes.get(s.dish_id)!.name, quantity: s.quantity });
    by.set(s.guest_key, f);
  }
  return [...by.values()];
}

// ---------- host ------------------------------------------------------------------------------------
export async function hostGroup(host: User) {
  const [g] = await q<GroupRow>(`SELECT * FROM group_orders WHERE host_id=$1 AND closed_at IS NULL AND expires_at > now()`, [host.id]);
  if (!g) return null;
  const r = await getRestaurant(g.restaurant_id);
  return { code: g.code, restaurant: { id: r.id, name: r.name }, expires_at: new Date(g.expires_at).toISOString(), friends: await friendsOf(g) };
}

export async function startGroup(host: User, restaurantId?: string) {
  const cart = await viewCart(host);
  const id = cart.restaurant?.id ?? restaurantId;
  if (!id) throw new TwiggyError('BAD_REQUEST', 'Pick a restaurant first.');
  const r = await getRestaurant(id);
  if (!r.is_open) throw new TwiggyError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders right now.`);
  await tx(async (db) => {
    await lockCart(host.id, db); // two quick clicks wait for each other instead of colliding
    await closeGroup(host, db);
    await q(`INSERT INTO group_orders (code,host_id,restaurant_id,expires_at) VALUES ($1,$2,$3, now() + make_interval(hours => $4))`,
      [randomBytes(12).toString('base64url'), host.id, r.id, HOURS_OPEN], db);
  });
  return hostGroup(host);
}

export async function closeGroup(host: Pick<User, 'id'>, db: Db = pool) {
  await q(`UPDATE group_orders SET closed_at=now() WHERE host_id=$1 AND closed_at IS NULL`, [host.id], db);
}

// ---------- friends ---------------------------------------------------------------------------------
export async function guestView(code: string, input: GuestInput = {}) {
  const g = await openGroup(code);
  const host = await userById(g.host_id);
  const me = input.guest_key ? guestKey(input.guest_key) : null;
  const [cart, all, friends] = await Promise.all([viewCart(host), shares(g), friendsOf(g)]);
  // The host's rules first; the friend's own can only hide more.
  const menu = await getMenu(host, g.restaurant_id, { diet: cart.constraints.diet, avoid_allergens: cart.constraints.avoid_allergens });
  const mine = guestRules(input);
  const sameRestaurant = !cart.restaurant || cart.restaurant.id === g.restaurant_id;
  return {
    host_name: host.name.split(' ')[0].slice(0, 30),
    restaurant: { id: menu.restaurant.id, name: menu.restaurant.name, cuisine: menu.restaurant.cuisine },
    cart: sameRestaurant ? { total: cart.total, items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })) } : { total: 0, items: [] },
    friends,
    mine: all.filter((s) => s.guest_key === me).map((s) => ({ dish_id: s.dish_id, quantity: s.quantity })),
    dishes: menu.dishes.filter((d) => checkDish(d, mine.diet, mine.avoid).safe)
      .map((d) => ({ id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens, rating: d.rating })),
  };
}

function guestRules(input: GuestInput) {
  if (input.avoid_allergens !== undefined && !Array.isArray(input.avoid_allergens)) throw new TwiggyError('BAD_REQUEST', 'avoid_allergens must be an array');
  return { diet: normalizeDiet(input.diet as string) ?? 'nonveg', avoid: normalizeAllergens(input.avoid_allergens as string[]) } as const;
}

export async function guestAdd(code: string, input: GuestInput) {
  const g = await openGroup(code);
  const key = guestKey(input.guest_key);
  const name = String(input.name ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!name) throw new TwiggyError('BAD_REQUEST', 'Enter your name first.');
  const qty = Number(input.quantity ?? 1);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_PORTIONS_PER_GUEST) throw new TwiggyError('BAD_REQUEST', `quantity must be between 1 and ${MAX_PORTIONS_PER_GUEST}`);
  const dish = await getDish(String(input.dish_id ?? ''));
  if (dish.restaurant_id !== g.restaurant_id) throw new TwiggyError('BAD_REQUEST', 'That dish is not from this group order\'s restaurant.');
  const rules = guestRules(input);
  const own = checkDish(dish, rules.diet, rules.avoid);
  if (!own.safe) throw new TwiggyError(own.allergen_conflicts.length ? 'ALLERGEN_CONFLICT' : 'DIET_CONFLICT', `${dish.name} ${own.reasons.join('; ')}, which you asked to avoid.`);

  const host = await userById(g.host_id);
  try {
    await addToCart(host, { dish_id: dish.id, quantity: qty }, async (db) => {
      // Runs in addToCart's transaction, holding the cart lock that place_order also takes, so a dish can't slip in after the order.
      await openGroup(code, db);
      // Forget shares of dishes the host has since removed, so old portions don't come back.
      await q(`DELETE FROM group_items gi WHERE gi.code=$1 AND NOT EXISTS (SELECT 1 FROM cart_items ci WHERE ci.user_id=$2 AND ci.dish_id=gi.dish_id)`, [code, host.id], db);
      const [{ n }] = await q<{ n: number }>(`SELECT COALESCE(SUM(quantity),0)::int AS n FROM group_items WHERE code=$1 AND guest_key=$2`, [code, key], db);
      if (n + qty > MAX_PORTIONS_PER_GUEST) throw new TwiggyError('BAD_REQUEST', `Each friend can add up to ${MAX_PORTIONS_PER_GUEST} portions.`);
      await q(`UPDATE group_items SET guest_name=$3 WHERE code=$1 AND guest_key=$2`, [code, key, name], db);
      await q(`INSERT INTO group_items (code,guest_key,guest_name,dish_id,quantity) VALUES ($1,$2,$3,$4,$5)
               ON CONFLICT (code,guest_key,dish_id) DO UPDATE SET quantity = group_items.quantity + EXCLUDED.quantity`, [code, key, name, dish.id, qty], db);
    });
  } catch (e) {
    // The original messages name the host's allergies, diet or budget. Friends only learn that it isn't possible.
    if (e instanceof TwiggyError && (e.code === 'ALLERGEN_CONFLICT' || e.code === 'DIET_CONFLICT')) throw new TwiggyError(e.code, `${dish.name} doesn't fit this group's food rules. Please pick another dish.`);
    if (e instanceof TwiggyError && e.code === 'BUDGET_EXCEEDED') throw new TwiggyError(e.code, 'That would go over this group\'s budget. Try a cheaper dish.');
    if (e instanceof TwiggyError && e.code === 'CART_RESTAURANT_MISMATCH') throw new TwiggyError('CONFLICT', 'Your friend switched to another restaurant. Ask them for a new link.');
    throw e;
  }
  return guestView(code, input);
}

/** Takes back one portion of a dish this friend added. It can't touch anyone else's. */
export async function guestRemove(code: string, input: GuestInput) {
  const g = await openGroup(code);
  const key = guestKey(input.guest_key);
  const dishId = String(input.dish_id ?? '');
  await tx(async (db) => {
    await lockCart(g.host_id, db);
    await openGroup(code, db);
    const [s] = await q<ShareRow>(`SELECT * FROM group_items WHERE code=$1 AND guest_key=$2 AND dish_id=$3`, [code, key, dishId], db);
    const [c] = await q<{ quantity: number }>(`SELECT quantity FROM cart_items WHERE user_id=$1 AND dish_id=$2`, [g.host_id, dishId], db);
    if (!s || !c) throw new TwiggyError('NOT_FOUND', 'You have not added that dish.');
    if (s.quantity > 1) await q(`UPDATE group_items SET quantity=quantity-1 WHERE code=$1 AND guest_key=$2 AND dish_id=$3`, [code, key, dishId], db);
    else await q(`DELETE FROM group_items WHERE code=$1 AND guest_key=$2 AND dish_id=$3`, [code, key, dishId], db);
    if (c.quantity > 1) await q(`UPDATE cart_items SET quantity=quantity-1 WHERE user_id=$1 AND dish_id=$2`, [g.host_id, dishId], db);
    else await q(`DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2`, [g.host_id, dishId], db);
    await q(`UPDATE carts SET updated_at=now(), restaurant_id = CASE WHEN EXISTS (SELECT 1 FROM cart_items WHERE user_id=$1) THEN restaurant_id END WHERE user_id=$1`, [g.host_id], db);
  });
  return guestView(code, input);
}
