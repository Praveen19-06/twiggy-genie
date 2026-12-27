import { createHash, randomBytes } from 'node:crypto';
import { pool, q, tx, type Db } from '../db/pool.js';
import { config } from '../config.js';
import { TwiggyError } from './errors.js';
import { etaMinutes, haversineKm } from './geo.js';
import { checkDish, normalizeAllergens, normalizeDiet, stricterDiet, type Diet } from './guardrails.js';
import { catalog, getDish, getRestaurant, type Dish } from './catalog.js';
import type { User } from './users.js';

export const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof LIFECYCLE)[number] | 'CANCELLED';
export const CANCELLABLE: OrderStatus[] = ['PLACED', 'ACCEPTED'];

/** Order status changes are published here; the web app streams them to the chat over SSE. */
interface CartRow { user_id: string; restaurant_id: string | null; avoid_allergens: string[]; diet: string | null; max_total: number | null }
interface CartItemRow { dish_id: string; quantity: number }

const rid = (p: string) => `${p}_${randomBytes(12).toString('base64url')}`;

/** Creates the cart if needed and locks its row until the transaction ends. */
export async function lockCart(userId: string, db: Db): Promise<CartRow> {
  await q(`INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId], db);
  const [c] = await q<CartRow>(`SELECT * FROM carts WHERE user_id=$1 FOR UPDATE`, [userId], db);
  return c;
}

function cartConstraints(user: User, cart: Pick<CartRow, 'avoid_allergens' | 'diet'>) {
  const diet: Diet = stricterDiet(user.diet, normalizeDiet(cart.diet));
  const avoid = normalizeAllergens([...user.allergens, ...(cart.avoid_allergens ?? [])]);
  return { diet, avoid };
}

function assertSafe(d: Dish, diet: Diet, avoid: string[]) {
  const v = checkDish(d, diet, avoid);
  if (v.allergen_conflicts.length) {
    throw new TwiggyError('ALLERGEN_CONFLICT', `${d.name} (${d.id}) contains ${v.allergen_conflicts.join(', ')}, which this user must avoid. Pick a different dish.`,
      { dish_id: d.id, allergens: v.allergen_conflicts });
  }
  if (v.diet_conflict) {
    throw new TwiggyError('DIET_CONFLICT', `${d.name} (${d.id}) is not allowed for a ${diet} diet (${v.reasons.join('; ')}). Pick a different dish.`,
      { dish_id: d.id, diet });
  }
}

async function loadCart(user: User, db: Db = pool) {
  const [cart] = await q<CartRow>(`SELECT * FROM carts WHERE user_id=$1`, [user.id], db);
  const items = cart ? await q<CartItemRow>(`SELECT dish_id, quantity FROM cart_items WHERE user_id=$1 ORDER BY dish_id`, [user.id], db) : [];
  return { cart: cart ?? null, items };
}

async function priceCart(user: User, cart: CartRow | null, items: CartItemRow[]) {
  const c = await catalog();
  const r = cart?.restaurant_id ? c.restaurants.get(cart.restaurant_id) ?? null : null;
  const lines = items.map((i) => {
    const d = c.dishes.get(i.dish_id)!;
    return { dish_id: d.id, name: d.name, quantity: i.quantity, unit_price: d.price, line_total: d.price * i.quantity,
      veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level, allergens: d.allergens, prep_minutes: d.prep_minutes };
  });
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  const km = r ? haversineKm(user, r) : 0;
  const eta = lines.length && r ? etaMinutes(Math.max(...lines.map((l) => l.prep_minutes)), km) : null;
  return { restaurant: r, lines, total, eta };
}

export async function viewCart(user: User) {
  const { cart, items } = await loadCart(user);
  const p = await priceCart(user, cart, items);
  const { diet, avoid } = cartConstraints(user, cart ?? { avoid_allergens: [], diet: null });
  const warnings: string[] = [];
  if (p.restaurant && !p.restaurant.is_open) warnings.push('Restaurant is closed; this cart cannot be ordered.');
  if (cart?.max_total && p.total > cart.max_total) warnings.push(`Total ₹${p.total} is above the stated budget of ₹${cart.max_total}.`);
  if (p.total > user.budget) warnings.push(`Total ₹${p.total} is above the profile's default budget of ₹${user.budget}.`);
  if (p.total > config.highValueThreshold) warnings.push(`Total is above ₹${config.highValueThreshold}: the user must confirm twice.`);
  return {
    restaurant: p.restaurant ? { id: p.restaurant.id, name: p.restaurant.name, is_open: p.restaurant.is_open } : null,
    items: p.lines.map(({ prep_minutes: _p, ...l }) => l),
    item_count: p.lines.reduce((s, l) => s + l.quantity, 0),
    total: p.total, currency: 'INR', eta_minutes: p.eta,
    constraints: { diet, avoid_allergens: avoid, max_total: cart?.max_total ?? null, profile_budget: user.budget },
    warnings,
  };
}

export interface AddToCartInput {
  dish_id: string; quantity?: number; mode?: 'add' | 'set'; replace_cart?: boolean;
  avoid_allergens?: string[]; diet?: string; max_total?: number;
}

/**
 * The only way a dish enters a cart. Allergen, diet, closed-restaurant, single-restaurant and budget rules
 * are all checked here, inside a transaction, regardless of what the calling model believes.
 * `alsoInTx` (group orders) runs in the same transaction after the cart is locked; if it throws, nothing is added.
 */
export async function addToCart(user: User, input: AddToCartInput, alsoInTx?: (db: Db) => Promise<void>) {
  const qty = input.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < 0 || qty > 50) throw new TwiggyError('BAD_REQUEST', 'quantity must be an integer between 0 and 50');
  const mode = input.mode ?? 'add';
  if (mode === 'add' && qty === 0) throw new TwiggyError('BAD_REQUEST', 'quantity must be at least 1 in add mode (use mode "set" with quantity 0 to remove)');
  const dish = await getDish(input.dish_id);
  const r = await getRestaurant(dish.restaurant_id);

  await tx(async (db) => {
    const cart = await lockCart(user.id, db);
    await alsoInTx?.(db);
    // Conversation-level constraints only ever tighten. They are stored on the cart so later adds and the preview re-check them.
    const newAvoid = normalizeAllergens([...(cart.avoid_allergens ?? []), ...(input.avoid_allergens ?? [])]);
    const newDiet = stricterDiet(stricterDiet(user.diet, normalizeDiet(cart.diet)), normalizeDiet(input.diet));
    const newMax = input.max_total !== undefined ? Math.min(input.max_total, cart.max_total ?? Infinity) : cart.max_total;
    const { diet, avoid } = cartConstraints(user, { avoid_allergens: newAvoid, diet: newDiet });

    const removing = mode === 'set' && qty === 0;
    if (!removing) {
      if (!r.is_open) throw new TwiggyError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders right now.`, { restaurant_id: r.id });
      assertSafe(dish, diet, avoid);
    }

    let items = await q<CartItemRow>(`SELECT dish_id, quantity FROM cart_items WHERE user_id=$1`, [user.id], db);
    if (cart.restaurant_id && cart.restaurant_id !== r.id && items.length && !removing) {
      if (!input.replace_cart) {
        const cur = await getRestaurant(cart.restaurant_id);
        throw new TwiggyError('CART_RESTAURANT_MISMATCH',
          `The cart has items from ${cur.name} (${cur.id}). A cart can only hold one restaurant. Ask the user, then call again with replace_cart=true to start a new cart.`,
          { cart_restaurant_id: cur.id });
      }
      await q(`DELETE FROM cart_items WHERE user_id=$1`, [user.id], db);
      items = [];
    }

    const existing = items.find((i) => i.dish_id === dish.id)?.quantity ?? 0;
    const next = mode === 'set' ? qty : existing + qty;
    if (next > 50) throw new TwiggyError('BAD_REQUEST', 'at most 50 of one dish per order');

    // Budget check on the resulting cart.
    const after = items.filter((i) => i.dish_id !== dish.id).concat(next > 0 ? [{ dish_id: dish.id, quantity: next }] : []);
    const c = await catalog();
    const total = after.reduce((s, i) => s + c.dishes.get(i.dish_id)!.price * i.quantity, 0);
    if (newMax != null && total > newMax) {
      throw new TwiggyError('BUDGET_EXCEEDED', `That would make the cart ₹${total}, above the user's budget of ₹${newMax}. Choose cheaper items or a smaller quantity.`,
        { would_be_total: total, max_total: newMax });
    }

    if (next > 0) {
      await q(`INSERT INTO cart_items (user_id,dish_id,quantity) VALUES ($1,$2,$3) ON CONFLICT (user_id,dish_id) DO UPDATE SET quantity=EXCLUDED.quantity`, [user.id, dish.id, next], db);
    } else {
      await q(`DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2`, [user.id, dish.id], db);
    }
    const remaining = after.length;
    await q(`UPDATE carts SET restaurant_id=$2, avoid_allergens=$3, diet=$4, max_total=$5, updated_at=now() WHERE user_id=$1`,
      [user.id, remaining ? r.id : null, newAvoid, newDiet === user.diet ? null : newDiet, newMax], db);
  });
  return viewCart(user);
}

export async function clearCart(user: User, db: Db = pool) {
  await q(`DELETE FROM cart_items WHERE user_id=$1`, [user.id], db);
  await q(`UPDATE carts SET restaurant_id=NULL, avoid_allergens='{}', diet=NULL, max_total=NULL, updated_at=now() WHERE user_id=$1`, [user.id], db);
}

function hashCart(restaurantId: string, items: CartItemRow[]) {
  const s = restaurantId + '|' + items.map((i) => `${i.dish_id}x${i.quantity}`).sort().join(',');
  return createHash('sha256').update(s).digest('hex');
}

/** Re-validates the whole cart (profile may have changed since items were added). */
async function validateCart(user: User, cart: CartRow | null, items: CartItemRow[], maxTotal?: number) {
  if (!cart?.restaurant_id || !items.length) throw new TwiggyError('CART_EMPTY', 'The cart is empty. Add dishes with add_to_cart first.');
  const p = await priceCart(user, cart, items);
  const r = p.restaurant!;
  if (!r.is_open) throw new TwiggyError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders right now.`, { restaurant_id: r.id });
  const { diet, avoid } = cartConstraints(user, cart);
  const c = await catalog();
  for (const i of items) assertSafe(c.dishes.get(i.dish_id)!, diet, avoid);
  const cap = [maxTotal, cart.max_total].filter((x): x is number => typeof x === 'number').reduce((a, b) => Math.min(a, b), Infinity);
  if (p.total > cap) throw new TwiggyError('BUDGET_EXCEEDED', `Cart total ₹${p.total} is above the user's budget of ₹${cap}.`, { total: p.total, max_total: cap });
  return p;
}

export async function previewOrder(user: User, opts: { max_total?: number } = {}) {
  const { cart, items } = await loadCart(user);
  const p = await validateCart(user, cart, items, opts.max_total);
  const id = rid('cnf');
  const high = p.total > config.highValueThreshold;
  const [row] = await q<{ expires_at: Date }>(
    `INSERT INTO order_previews (id,user_id,restaurant_id,cart_hash,items,total,eta_minutes,high_value,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(secs => $9)) RETURNING expires_at`,
    [id, user.id, p.restaurant!.id, hashCart(p.restaurant!.id, items), JSON.stringify(p.lines), p.total, p.eta, high, config.confirmationTtlSeconds]);
  const warnings: string[] = [];
  if (p.total > user.budget) warnings.push(`Total ₹${p.total} is above the user's default budget of ₹${user.budget}. Point this out.`);
  return {
    confirmation_id: id,
    expires_at: new Date(row.expires_at).toISOString(),
    restaurant: { id: p.restaurant!.id, name: p.restaurant!.name },
    items: p.lines.map(({ prep_minutes: _p, ...l }) => l),
    total: p.total, currency: 'INR', eta_minutes: p.eta!,
    delivery_address: user.address_line,
    high_value: high,
    warnings,
    next_step: high
      ? `Show this preview to the user. The total is above ₹${config.highValueThreshold}, so the user must say yes, and then confirm a SECOND time that they want to spend ₹${p.total}. Only then call place_order with this confirmation_id and high_value_reconfirmed=true.`
      : 'Show this preview to the user and wait for an explicit "yes". Only then call place_order with this confirmation_id.',
  };
}

export async function placeOrder(user: User, input: { confirmation_id: string; high_value_reconfirmed?: boolean }) {
  const cid = String(input.confirmation_id ?? '').trim();
  if (!cid) throw new TwiggyError('CONFIRMATION_REQUIRED', 'place_order needs the confirmation_id returned by preview_order.');
  const order = await tx(async (db) => {
    const [pv] = await q<any>(`SELECT *, expires_at < now() AS expired FROM order_previews WHERE id=$1 AND user_id=$2 FOR UPDATE`, [cid, user.id], db);
    if (!pv) throw new TwiggyError('CONFIRMATION_INVALID', 'Unknown confirmation_id for this user. Call preview_order and show the user the preview first.');
    if (pv.used_at) throw new TwiggyError('CONFIRMATION_USED', 'This confirmation_id was already used. Each preview can place one order.');
    if (pv.expired) throw new TwiggyError('CONFIRMATION_EXPIRED', 'This confirmation_id has expired. Call preview_order again and re-confirm with the user.');

    const cart = await lockCart(user.id, db);
    const items = await q<CartItemRow>(`SELECT dish_id, quantity FROM cart_items WHERE user_id=$1`, [user.id], db);
    if (!cart.restaurant_id || hashCart(cart.restaurant_id, items) !== pv.cart_hash) {
      throw new TwiggyError('CART_CHANGED', 'The cart changed after this preview. Call preview_order again and show the user the new preview.');
    }
    if (pv.high_value && input.high_value_reconfirmed !== true) {
      throw new TwiggyError('HIGH_VALUE_RECONFIRM_REQUIRED',
        `This order is ₹${pv.total}, above ₹${config.highValueThreshold}. Ask the user to confirm a second time, then call place_order again with high_value_reconfirmed=true.`,
        { total: pv.total });
    }
    const p = await validateCart(user, cart, items);

    await q(`UPDATE order_previews SET used_at=now() WHERE id=$1`, [cid], db);
    const id = rid('ord');
    const history = [{ status: 'PLACED', at: new Date().toISOString() }];
    const [o] = await q<any>(
      `INSERT INTO orders (id,user_id,restaurant_id,confirmation_id,items,total,eta_minutes,delivery_address,status,status_history)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PLACED',$9) RETURNING *`,
      [id, user.id, p.restaurant!.id, cid, JSON.stringify(p.lines.map(({ prep_minutes: _p, ...l }) => l)), p.total, p.eta, user.address_line, JSON.stringify(history)], db);
    await clearCart(user, db);
    await q(`UPDATE group_orders SET closed_at=now() WHERE host_id=$1 AND closed_at IS NULL`, [user.id], db); // the shared link ends with the order
    return o;
  });
  const out = await presentOrder(order);
  return out;
}

async function presentOrder(o: any) {
  const r = await getRestaurant(o.restaurant_id);
  const placed = new Date(o.placed_at).getTime();
  const remaining = o.status === 'DELIVERED' || o.status === 'CANCELLED' ? 0 : Math.max(0, Math.round(o.eta_minutes - (Date.now() - placed) / 60000));
  return {
    order_id: o.id, status: o.status as OrderStatus,
    restaurant: { id: r.id, name: r.name },
    items: o.items, total: o.total, currency: 'INR',
    eta_minutes: o.eta_minutes, eta_remaining_minutes: remaining,
    delivery_address: o.delivery_address,
    placed_at: new Date(o.placed_at).toISOString(),
    status_history: o.status_history,
    cancellable: CANCELLABLE.includes(o.status),
  };
}

/**
 * Order-status simulator. Each lifecycle step takes SIM_STEP_SECONDS. Status is derived from elapsed time,
 * so it is correct even if the process slept (we also run it on every read).
 */
export async function advanceOrders(userId?: string) {
  const step = Math.max(1, config.simStepSeconds);
  // Elapsed time comes from the database clock, the same clock that set placed_at (app and DB clocks can differ).
  const rows = await q<any>(
    `SELECT *, EXTRACT(EPOCH FROM (now() - placed_at))::float8 AS elapsed_s FROM orders
     WHERE status NOT IN ('DELIVERED','CANCELLED') ${userId ? 'AND user_id=$1' : ''}`, userId ? [userId] : []);
  for (const { elapsed_s, ...o } of rows) {
    const elapsed = Number(elapsed_s);
    const target = Math.min(LIFECYCLE.length - 1, Math.floor(elapsed / step));
    const cur = LIFECYCLE.indexOf(o.status);
    if (target <= cur) continue;
    const history = [...o.status_history];
    for (let i = cur + 1; i <= target; i++) {
      history.push({ status: LIFECYCLE[i], at: new Date(new Date(o.placed_at).getTime() + i * step * 1000).toISOString() });
    }
    // `AND status=$4` makes concurrent advances (several streams, the timer) safe: only one update wins.
    await q(
      `UPDATE orders SET status=$2, status_history=$3, updated_at=now() WHERE id=$1 AND status=$4`,
      [o.id, LIFECYCLE[target], JSON.stringify(history), o.status]);
  }
}

/**
 * Orders of one user that changed after `sinceMs` (database clock, epoch ms), after advancing their status.
 * With `sinceMs = null`, the orders that changed in the last `LOOKBACK_MS` (the state a new listener already
 * knows). Reads the database rather than an in-process event bus, so live tracking works however many server
 * instances run (Vercel functions, several containers). `now_ms` is the cursor for the next call.
 */
export const LOOKBACK_MS = 5000;
export async function orderChangesSince(userId: string, sinceMs: number | null) {
  await advanceOrders(userId);
  const rows = await q<any>(
    `SELECT *, (EXTRACT(EPOCH FROM now()) * 1000)::float8 AS now_ms, (EXTRACT(EPOCH FROM updated_at) * 1000)::float8 AS updated_ms
     FROM orders WHERE user_id=$1 AND updated_at > COALESCE(to_timestamp($2::float8 / 1000), now() - make_interval(secs => $3::float8 / 1000))
     ORDER BY updated_at`, [userId, sinceMs, LOOKBACK_MS]);
  const [{ now_ms }] = rows.length ? rows : await q<{ now_ms: number }>(`SELECT (EXTRACT(EPOCH FROM now()) * 1000)::float8 AS now_ms`);
  return {
    now_ms: Number(now_ms),
    changes: await Promise.all(rows.map(async ({ now_ms: _n, updated_ms, ...o }) => ({ updated_ms: Number(updated_ms), order: await presentOrder(o) }))),
  };
}

let timer: NodeJS.Timeout | null = null;
export function startSimulator(intervalMs = 2000) {
  if (timer) return;
  timer = setInterval(() => { advanceOrders().catch((e) => console.error('simulator', e)); }, intervalMs);
  timer.unref();
}
export function stopSimulator() { if (timer) clearInterval(timer); timer = null; }

export async function trackOrder(user: User, orderId?: string) {
  await advanceOrders(user.id);
  const rows = orderId
    ? await q<any>(`SELECT * FROM orders WHERE id=$1 AND user_id=$2`, [orderId, user.id])
    : await q<any>(`SELECT * FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT 1`, [user.id]);
  if (!rows[0]) throw new TwiggyError('NOT_FOUND', orderId ? `order ${orderId} not found` : 'this user has no orders yet');
  return presentOrder(rows[0]);
}

export async function cancelOrder(user: User, orderId: string) {
  await advanceOrders(user.id);
  const [o] = await q<any>(`SELECT * FROM orders WHERE id=$1 AND user_id=$2`, [orderId, user.id]);
  if (!o) throw new TwiggyError('NOT_FOUND', `order ${orderId} not found`);
  if (!CANCELLABLE.includes(o.status)) {
    throw new TwiggyError('NOT_CANCELLABLE', `Order is ${o.status}; orders can only be cancelled while PLACED or ACCEPTED.`, { status: o.status });
  }
  const history = [...o.status_history, { status: 'CANCELLED', at: new Date().toISOString() }];
  const [u] = await q<any>(`UPDATE orders SET status='CANCELLED', status_history=$2, updated_at=now() WHERE id=$1 AND status=$3 RETURNING *`,
    [o.id, JSON.stringify(history), o.status]);
  if (!u) throw new TwiggyError('CONFLICT', 'order status changed while cancelling; try again');
  const out = await presentOrder(u);
  return out;
}

export async function listOrders(user: User, limit = 10) {
  await advanceOrders(user.id);
  const rows = await q<any>(`SELECT * FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT $2`, [user.id, Math.min(limit, 50)]);
  return Promise.all(rows.map(presentOrder));
}

/** Preference memory: what this user orders most (G2: "your usual from Meghana's?"). */
export async function orderHistory(user: User) {
  const orders = await listOrders(user, 20);
  const counts = new Map<string, { dish_id: string; name: string; restaurant_id: string; restaurant_name: string; times: number; last_ordered: string }>();
  for (const o of orders.filter((o) => o.status !== 'CANCELLED')) {
    for (const it of o.items as any[]) {
      const k = it.dish_id;
      const cur = counts.get(k) ?? { dish_id: it.dish_id, name: it.name, restaurant_id: o.restaurant.id, restaurant_name: o.restaurant.name, times: 0, last_ordered: o.placed_at };
      cur.times += 1;
      counts.set(k, cur);
    }
  }
  const usual = [...counts.values()].sort((a, b) => b.times - a.times || b.last_ordered.localeCompare(a.last_ordered)).slice(0, 5);
  return {
    recent_orders: orders.slice(0, 5).map((o) => ({ order_id: o.order_id, restaurant: o.restaurant, status: o.status, total: o.total, placed_at: o.placed_at,
      items: (o.items as any[]).map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })) })),
    usual_dishes: usual,
  };
}
