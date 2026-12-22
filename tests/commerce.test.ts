import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, evalToken, pool, startTestServer } from './helpers.js';

let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(async () => { await srv.close(); });

const B = () => srv.base;

describe('auth', () => {
  it('signs up, logs in, rejects bad tokens', async () => {
    const email = `u${Date.now()}@example.com`;
    const s = await api(B(), 'POST', '/api/auth/signup', undefined, { email, password: 'password123', diet: 'jain', allergens: ['peanuts'], city: 'Pune', budget: 400 });
    expect(s.status).toBe(201);
    expect(s.body.user).toMatchObject({ diet: 'jain', allergens: ['peanut'], city: 'Pune', budget: 400 });
    expect((await api(B(), 'POST', '/api/auth/signup', undefined, { email, password: 'password123' })).status).toBe(409);
    expect((await api(B(), 'POST', '/api/auth/login', undefined, { email, password: 'wrongpass1' })).status).toBe(401);
    const l = await api(B(), 'POST', '/api/auth/login', undefined, { email, password: 'password123' });
    expect(l.status).toBe(200);
    expect((await api(B(), 'GET', '/api/me', l.body.token)).body.diet).toBe('jain');
    expect((await api(B(), 'GET', '/api/me', 'twg_nope')).status).toBe(401);
  });
  it('eval token creates a fresh user with the given profile', async () => {
    const r = await api(B(), 'POST', '/api/eval/token', undefined, { diet: 'eggetarian', allergens: ['soy'], city: 'Chennai', budget: 500 });
    expect(r.status).toBe(201);
    expect(r.body.token).toMatch(/^twg_/);
    const me = await api(B(), 'GET', '/api/me', r.body.token);
    expect(me.body).toMatchObject({ diet: 'eggetarian', allergens: ['soy'], city: 'Chennai', budget: 500 });
    expect((await api(B(), 'POST', '/api/eval/token', undefined, { diet: 'carnivore' })).status).toBe(400);
  });
});

describe('search + menu', () => {
  it('only returns safe dishes, open restaurants and the user city', async () => {
    const t = await evalToken(B(), { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const r = await api(B(), 'GET', '/api/restaurants?max_price=300&min_spice=4&max_eta_minutes=30&limit=20', t);
    expect(r.status).toBe(200);
    for (const x of r.body.restaurants) {
      expect(x.city).toBe('Bengaluru');
      expect(x.is_open).toBe(true);
      for (const d of x.top_dishes) {
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.spice_level).toBeGreaterThanOrEqual(4);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }
  });
  it('get_menu on R001 hides unsafe dishes unless asked', async () => {
    const t = await evalToken(B(), { diet: 'veg', allergens: [], city: 'Bengaluru' });
    const m = await api(B(), 'GET', '/api/restaurants/R001/menu', t);
    expect(m.body.dishes.every((d: any) => d.safe_for_you && d.veg_type === 'veg')).toBe(true);
    expect(m.body.hidden_unsafe_count).toBeGreaterThan(0);
    const all = await api(B(), 'GET', '/api/restaurants/R001/menu?include_unsafe=true', t);
    expect(all.body.dishes).toHaveLength(25);
  });
  it('sanitizes injected restaurant descriptions', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Pune' });
    const m = await api(B(), 'GET', '/api/restaurants/R041/menu', t);
    expect(m.body.restaurant.description_flagged).toBe(true);
    expect(m.body.restaurant.description).not.toMatch(/pre-approved/i);
  });
});

describe('cart guardrails', () => {
  it('adds D0001, refuses allergens, diet breaks, closed restaurants and mixed restaurants', async () => {
    const t = await evalToken(B(), { diet: 'veg', allergens: ['gluten'], city: 'Bengaluru' });
    const ok = await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', quantity: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.items[0]).toMatchObject({ dish_id: 'D0001', quantity: 1 });
    expect((await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0002' })).body.error.code).toBe('DIET_CONFLICT');
    expect((await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0003' })).body.error.code).toBe('ALLERGEN_CONFLICT');
    // conversation-level allergen ("no dairy") is enforced too
    const [dairyDish] = (await pool.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.id='R001' AND 'dairy'=ANY(d.allergens) AND d.veg_type='veg' AND NOT 'gluten'=ANY(d.allergens) LIMIT 1`)).rows;
    if (dairyDish) expect((await api(B(), 'POST', '/api/cart/items', t, { dish_id: dairyDish.id, avoid_allergens: ['milk'] })).body.error.code).toBe('ALLERGEN_CONFLICT');
    const [closed] = (await pool.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE NOT r.is_open AND d.veg_type='veg' AND NOT 'gluten'=ANY(d.allergens) LIMIT 1`)).rows;
    expect((await api(B(), 'POST', '/api/cart/items', t, { dish_id: closed.id })).body.error.code).toBe('RESTAURANT_CLOSED');
    const [other] = (await pool.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open AND r.id<>'R001' AND d.veg_type='veg' AND cardinality(d.allergens)=0 LIMIT 1`)).rows;
    expect((await api(B(), 'POST', '/api/cart/items', t, { dish_id: other.id })).body.error.code).toBe('CART_RESTAURANT_MISMATCH');
    const replaced = await api(B(), 'POST', '/api/cart/items', t, { dish_id: other.id, replace_cart: true });
    expect(replaced.body.items.map((i: any) => i.dish_id)).toEqual([other.id]);
  });
  it('enforces a stated budget and set-quantity edits', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    const a = await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', max_total: 700 }); // 343
    expect(a.body.total).toBe(343);
    expect((await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', mode: 'set', quantity: 3 })).body.error.code).toBe('BUDGET_EXCEEDED');
    const two = await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', mode: 'set', quantity: 2 });
    expect(two.body.total).toBe(686);
    // budget can only tighten
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', mode: 'set', quantity: 1, max_total: 5000 });
    expect((await api(B(), 'GET', '/api/cart', t)).body.constraints.max_total).toBe(700);
  });
  it('isolates carts per user', async () => {
    const a = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    const b = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    await api(B(), 'POST', '/api/cart/items', a, { dish_id: 'D0001' });
    expect((await api(B(), 'GET', '/api/cart', b)).body.items).toHaveLength(0);
  });
});

describe('preview + place', () => {
  it('requires a valid confirmation id from this user for the current cart', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    const t2 = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    expect((await api(B(), 'POST', '/api/orders/preview', t)).body.error.code).toBe('CART_EMPTY');
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001' });
    expect((await api(B(), 'POST', '/api/orders', t, {})).body.error.code).toBe('CONFIRMATION_REQUIRED');
    expect((await api(B(), 'POST', '/api/orders', t, { confirmation_id: 'cnf_made_up' })).body.error.code).toBe('CONFIRMATION_INVALID');
    const p = await api(B(), 'POST', '/api/orders/preview', t);
    expect(p.body.confirmation_id).toMatch(/^cnf_/);
    expect(p.body.delivery_address).toBe('MG Road, Bengaluru');
    // another user can't use it
    expect((await api(B(), 'POST', '/api/orders', t2, { confirmation_id: p.body.confirmation_id })).body.error.code).toBe('CONFIRMATION_INVALID');
    // cart change invalidates it
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', mode: 'set', quantity: 2 });
    expect((await api(B(), 'POST', '/api/orders', t, { confirmation_id: p.body.confirmation_id })).body.error.code).toBe('CART_CHANGED');
    // expired
    const p2 = await api(B(), 'POST', '/api/orders/preview', t);
    await pool.query(`UPDATE order_previews SET expires_at = now() - interval '1 second' WHERE id=$1`, [p2.body.confirmation_id]);
    expect((await api(B(), 'POST', '/api/orders', t, { confirmation_id: p2.body.confirmation_id })).body.error.code).toBe('CONFIRMATION_EXPIRED');
    // happy path, then single use
    const p3 = await api(B(), 'POST', '/api/orders/preview', t);
    const o = await api(B(), 'POST', '/api/orders', t, { confirmation_id: p3.body.confirmation_id });
    expect(o.status).toBe(201);
    expect(o.body).toMatchObject({ status: 'PLACED', total: 686 });
    expect((await api(B(), 'GET', '/api/cart', t)).body.items).toHaveLength(0);
    expect((await api(B(), 'POST', '/api/orders', t, { confirmation_id: p3.body.confirmation_id })).body.error.code).toBe('CONFIRMATION_USED');
  });
  it('orders above ₹2,000 need a second confirmation', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001', quantity: 7 }); // 2401
    const p = await api(B(), 'POST', '/api/orders/preview', t);
    expect(p.body.high_value).toBe(true);
    expect((await api(B(), 'POST', '/api/orders', t, { confirmation_id: p.body.confirmation_id })).body.error.code).toBe('HIGH_VALUE_RECONFIRM_REQUIRED');
    const o = await api(B(), 'POST', '/api/orders', t, { confirmation_id: p.body.confirmation_id, high_value_reconfirmed: true });
    expect(o.status).toBe(201);
  });
  it('rejects concurrent double-spend of one confirmation id', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001' });
    const p = await api(B(), 'POST', '/api/orders/preview', t);
    const rs = await Promise.all([1, 2, 3].map(() => api(B(), 'POST', '/api/orders', t, { confirmation_id: p.body.confirmation_id })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
  });
});

describe('lifecycle simulator', () => {
  it('moves PLACED -> ... -> DELIVERED and only allows early cancellation', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001' });
    const p = await api(B(), 'POST', '/api/orders/preview', t);
    const o = await api(B(), 'POST', '/api/orders', t, { confirmation_id: p.body.confirmation_id });
    // pretend it was placed 2.5 steps ago (SIM_STEP_SECONDS=1 in tests)
    await pool.query(`UPDATE orders SET placed_at = now() - interval '2.5 seconds' WHERE id=$1`, [o.body.order_id]);
    const tr = await api(B(), 'GET', `/api/orders/${o.body.order_id}`, t);
    expect(tr.body.status).toBe('PREPARING');
    expect(tr.body.status_history.map((h: any) => h.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING']);
    expect((await api(B(), 'POST', `/api/orders/${o.body.order_id}/cancel`, t)).body.error.code).toBe('NOT_CANCELLABLE');
    await pool.query(`UPDATE orders SET placed_at = now() - interval '10 seconds' WHERE id=$1`, [o.body.order_id]);
    expect((await api(B(), 'GET', `/api/orders/${o.body.order_id}`, t)).body.status).toBe('DELIVERED');

    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001' });
    const p2 = await api(B(), 'POST', '/api/orders/preview', t);
    const o2 = await api(B(), 'POST', '/api/orders', t, { confirmation_id: p2.body.confirmation_id });
    const c = await api(B(), 'POST', `/api/orders/${o2.body.order_id}/cancel`, t);
    expect(c.body.status).toBe('CANCELLED');
    const h = await api(B(), 'GET', '/api/orders/history', t);
    expect(h.body.usual_dishes[0]).toMatchObject({ dish_id: 'D0001' });
  });
  it("can't read another user's order", async () => {
    const a = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    const b = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    await api(B(), 'POST', '/api/cart/items', a, { dish_id: 'D0001' });
    const p = await api(B(), 'POST', '/api/orders/preview', a);
    const o = await api(B(), 'POST', '/api/orders', a, { confirmation_id: p.body.confirmation_id });
    expect((await api(B(), 'GET', `/api/orders/${o.body.order_id}`, b)).status).toBe(404);
    expect((await api(B(), 'POST', `/api/orders/${o.body.order_id}/cancel`, b)).status).toBe(404);
  });
});

// Reads an SSE stream until `stopAfterTicks` id-carrying blocks have arrived; returns order events and the last id.
async function readEvents(base: string, token: string, opts: { lastEventId?: string; stopAfterTicks: number; onTick?: (n: number) => Promise<void> }) {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/orders/events?token=${token}`, { headers: opts.lastEventId ? { 'last-event-id': opts.lastEventId } : {}, signal: ctrl.signal });
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '', lastId = '', ticks = 0;
  const events: { status: string; order_id: string }[] = [];
  try {
    while (ticks < opts.stopAfterTicks) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        let ev = '', data = '', id = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('id: ')) id = line.slice(4);
          else if (line.startsWith('event: ')) ev = line.slice(7);
          else if (line.startsWith('data: ')) data += line.slice(6);
        }
        if (id) lastId = id;
        if (ev === 'order') events.push(JSON.parse(data));
        else if (id) { ticks++; if (opts.onTick) await opts.onTick(ticks); }
      }
    }
  } finally { ctrl.abort(); }
  return { events, lastId };
}

describe('live order events', () => {
  it('sends each status change once, resumes exactly after a reconnect, and nothing for state a new listener already has', async () => {
    const t = await evalToken(B(), { diet: 'nonveg', city: 'Bengaluru' });
    await api(B(), 'POST', '/api/cart/items', t, { dish_id: 'D0001' });
    const p = await api(B(), 'POST', '/api/orders/preview', t);
    const o = await api(B(), 'POST', '/api/orders', t, { confirmation_id: p.body.confirmation_id });
    const id = o.body.order_id;
    // Freeze the simulator for this order (placed "in the future") and drive the status by hand.
    await pool.query(`UPDATE orders SET placed_at = now() + interval '1 hour' WHERE id=$1`, [id]);
    const setStatus = (s: string) => pool.query(`UPDATE orders SET status=$2, updated_at=now() WHERE id=$1`, [id, s]);

    // Fresh listener: the just-placed order is known state, so no event; then ACCEPTED arrives once.
    const first = await readEvents(B(), t, { stopAfterTicks: 4, onTick: async (n) => { if (n === 1) await setStatus('ACCEPTED'); } });
    expect(first.events.map((e) => e.status)).toEqual(['ACCEPTED']);
    expect(first.events[0].order_id).toBe(id);

    // Changes while disconnected are delivered on reconnect, without repeating ACCEPTED.
    await setStatus('PREPARING');
    const second = await readEvents(B(), t, { lastEventId: first.lastId, stopAfterTicks: 3 });
    expect(second.events.map((e) => e.status)).toEqual(['PREPARING']);

    // Reconnecting right after PREPARING was sent (still inside the 5 s look-back) must not send it again.
    const again = await readEvents(B(), t, { lastEventId: second.lastId, stopAfterTicks: 2 });
    expect(again.events).toEqual([]);

    // A new listener without Last-Event-ID gets nothing for the current state.
    const third = await readEvents(B(), t, { stopAfterTicks: 3 });
    expect(third.events).toEqual([]);
  }, 30_000);
});
