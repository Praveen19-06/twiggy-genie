import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, evalToken, pool, startTestServer } from './helpers.js';

let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(async () => { await srv.close(); });

const call = (method: string, path: string, token?: string, body?: unknown) => api(srv.base, method, path, token, body);
const ASHA = { guest_key: 'asha-key-0123456789', name: 'Asha' };
const RAVI = { guest_key: 'ravi-key-0123456789', name: 'Ravi' };

/** A vegetarian, peanut-allergic host with an open group at a restaurant that also sells unsafe dishes. */
async function group(profile: Record<string, unknown> = {}) {
  const host = await evalToken(srv.base, { name: 'Praveen K', diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500, ...profile });
  const { rows } = await pool.query(`SELECT r.id FROM restaurants r JOIN dishes d ON d.restaurant_id=r.id WHERE r.is_open AND r.city='Bengaluru' GROUP BY r.id
    HAVING bool_or(d.veg_type='nonveg') AND bool_or('peanut'=ANY(d.allergens)) AND count(*) FILTER (WHERE d.veg_type='veg' AND NOT 'peanut'=ANY(d.allergens)) >= 3 ORDER BY r.id LIMIT 1`);
  const rid = rows[0].id as string;
  const g = await call('POST', '/api/group', host, { restaurant_id: rid });
  expect(g.status).toBe(201);
  const code = g.body.group.code as string;
  const dishes = (await call('POST', `/api/group/${code}/view`)).body.dishes as { id: string; price: number; allergens: string[] }[];
  const other = async (where: string) => (await pool.query(`SELECT id FROM dishes WHERE restaurant_id=$1 AND ${where} LIMIT 1`, [rid])).rows[0].id as string;
  return { host, code, dishes, other, rid, add: (who: object, dish_id: string, more: object = {}) => call('POST', `/api/group/${code}/add`, undefined, { ...who, dish_id, ...more }) };
}

describe('group orders', () => {
  it('friends without an account add to one cart, and the host sees who added what', async () => {
    const { host, code, dishes, add } = await group();
    expect((await add(ASHA, dishes[0].id, { quantity: 2 })).status).toBe(200);
    expect((await add(RAVI, dishes[0].id)).status).toBe(200);
    expect((await call('GET', '/api/cart', host)).body.items).toMatchObject([{ dish_id: dishes[0].id, quantity: 3 }]);
    const g = (await call('GET', '/api/group', host)).body.group;
    expect(g.code).toBe(code);
    expect(g.friends.map((f: any) => [f.name, f.items[0].quantity])).toEqual([['Asha', 2], ['Ravi', 1]]);
  });

  it("keeps the host's allergens and diet, without telling friends what they are", async () => {
    const { host, code, dishes, other, add } = await group();
    for (const where of [`'peanut'=ANY(allergens)`, `veg_type='nonveg' AND NOT 'peanut'=ANY(allergens)`]) {
      const id = await other(where);
      expect(dishes.some((d) => d.id === id)).toBe(false);
      const r = await add(ASHA, id);
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).not.toMatch(/peanut|veg diet|vegetarian/i);
    }
    expect((await call('GET', '/api/cart', host)).body.items).toHaveLength(0);
    const view = await call('POST', `/api/group/${code}/view`);
    expect(Object.keys(view.body).sort()).toEqual(['cart', 'dishes', 'friends', 'host_name', 'mine', 'restaurant']);
    expect(view.body.host_name).toBe('Praveen');
  });

  it("a friend's own allergies hide and block dishes for them only", async () => {
    const { code, dishes, add } = await group({ allergens: [] });
    const dish = dishes.find((d) => d.allergens.length)!;
    const mine = await call('POST', `/api/group/${code}/view`, undefined, { avoid_allergens: dish.allergens });
    expect(mine.body.dishes.some((d: any) => d.id === dish.id)).toBe(false);
    expect((await add(ASHA, dish.id, { avoid_allergens: dish.allergens })).body.error.code).toBe('ALLERGEN_CONFLICT');
    expect((await add(RAVI, dish.id)).status).toBe(200);
  });

  it('a dish added after the preview makes that confirmation id useless, and the link ends with the order', async () => {
    const { host, dishes, add } = await group();
    await add(ASHA, dishes[0].id);
    const old = (await call('POST', '/api/orders/preview', host)).body;
    await add(RAVI, dishes[1].id);
    expect((await call('POST', '/api/orders', host, { confirmation_id: old.confirmation_id })).body.error.code).toBe('CART_CHANGED');
    const fresh = (await call('POST', '/api/orders/preview', host)).body;
    expect((await call('POST', '/api/orders', host, { confirmation_id: fresh.confirmation_id, high_value_reconfirmed: true })).status).toBe(201);
    expect((await add(ASHA, dishes[0].id)).status).toBe(404);
    expect((await call('GET', '/api/cart', host)).body.items).toHaveLength(0);
    expect((await call('GET', '/api/group', host)).body.group).toBeNull();
  });

  it("friends can take back only their own dishes, never the host's or another friend's", async () => {
    const { host, code, dishes, add } = await group();
    await call('POST', '/api/cart/items', host, { dish_id: dishes[1].id });
    await add(ASHA, dishes[0].id);
    const remove = (who: object, dish_id: string) => call('POST', `/api/group/${code}/remove`, undefined, { ...who, dish_id });
    expect((await remove(RAVI, dishes[0].id)).status).toBe(404);
    expect((await remove(ASHA, dishes[1].id)).status).toBe(404);
    expect((await remove(ASHA, dishes[0].id)).body.mine).toEqual([]);
    expect((await call('GET', '/api/cart', host)).body.items.map((i: any) => i.dish_id)).toEqual([dishes[1].id]);
  });

  it("holds the host's stated budget and the per-friend limit, even with simultaneous adds", async () => {
    const { host, dishes, add } = await group();
    const cheap = [...dishes].sort((a, b) => a.price - b.price)[0];
    await call('POST', '/api/cart/items', host, { dish_id: cheap.id, max_total: cheap.price * 3 });
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => add({ guest_key: `friend-key-00000000${i}`, name: `F${i}` }, cheap.id)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(2);
    expect(rs.find((r) => r.status !== 200)!.body.error).toEqual({ code: 'BUDGET_EXCEEDED', message: expect.not.stringMatching(/₹/) });
    const b = await group();
    expect((await b.add(ASHA, b.dishes[0].id, { quantity: 20 })).status).toBe(200);
    expect((await b.add(ASHA, b.dishes[1].id)).status).toBe(400);
  });

  it('rejects unknown, stopped and expired links, dishes from elsewhere, and missing names', async () => {
    const { host, code, dishes, rid, add } = await group();
    expect((await call('POST', '/api/group/nope/view')).status).toBe(404);
    const elsewhere = (await pool.query(`SELECT id FROM dishes WHERE restaurant_id<>$1 LIMIT 1`, [rid])).rows[0].id;
    expect((await add(ASHA, elsewhere)).status).toBe(400);
    expect((await add({ ...ASHA, name: ' <> ' }, dishes[0].id)).status).toBe(400);
    expect((await call('GET', '/api/group')).status).toBe(401);
    await pool.query(`UPDATE group_orders SET expires_at=now() - interval '1 minute' WHERE code=$1`, [code]);
    expect((await add(ASHA, dishes[0].id)).status).toBe(404);
    const again = (await call('POST', '/api/group', host, { restaurant_id: rid })).body.group.code;
    expect(again).not.toBe(code);
    await call('DELETE', '/api/group', host);
    expect((await call('POST', `/api/group/${again}/view`)).status).toBe(404);
  });
});
