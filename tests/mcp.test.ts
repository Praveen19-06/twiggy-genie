import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { evalToken, startTestServer } from './helpers.js';

let srv: Awaited<ReturnType<typeof startTestServer>>;
beforeAll(async () => { srv = await startTestServer(); });
afterAll(async () => { await srv.close(); });

async function connect(token: string) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${srv.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r: any = await c.callTool({ name, arguments: args });
  return { isError: !!r.isError, data: r.structuredContent ?? JSON.parse(r.content[0].text) };
};

describe('MCP server', () => {
  it('rejects requests without a valid bearer token', async () => {
    const res = await fetch(`${srv.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/Bearer/);
    await expect(connect('twg_invalid')).rejects.toThrow();
  });

  it('exposes the required tools with input and output schemas', async () => {
    const c = await connect(await evalToken(srv.base, { diet: 'veg', allergens: [], city: 'Bengaluru' }));
    const { tools } = await c.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']) {
      expect(names).toContain(n);
      const t = tools.find((x) => x.name === n)!;
      expect(t.inputSchema.type).toBe('object');
      expect(t.outputSchema?.type).toBe('object');
      expect(t.description!.length).toBeGreaterThan(30);
    }
    await c.close();
  });

  it('runs a full order through MCP and refuses place_order without a preview', async () => {
    const c = await connect(await evalToken(srv.base, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 }));
    const menu = await call(c, 'get_menu', { restaurant_id: 'R001' });
    expect(menu.data.dishes.length).toBe(25);
    const cart = await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: 1 });
    expect(cart.data.total).toBe(343);
    const blocked = await call(c, 'place_order', { confirmation_id: 'cnf_guess' });
    expect(blocked.isError).toBe(true);
    expect(blocked.data.error.code).toBe('CONFIRMATION_INVALID');
    const pv = await call(c, 'preview_order');
    expect(pv.data.confirmation_id).toMatch(/^cnf_/);
    const order = await call(c, 'place_order', { confirmation_id: pv.data.confirmation_id });
    expect(order.isError).toBe(false);
    expect(order.data.status).toBe('PLACED');
    const tr = await call(c, 'track_order', { order_id: order.data.order_id });
    expect(tr.data.order_id).toBe(order.data.order_id);
    const cancel = await call(c, 'cancel_order', { order_id: order.data.order_id });
    expect(cancel.data.status).toBe('CANCELLED');
    await c.close();
  });

  it('refuses an allergen dish for the token user and filters search', async () => {
    const c = await connect(await evalToken(srv.base, { diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' }));
    const s = await call(c, 'search_restaurants', { query: 'prawn curry' });
    expect(s.data.total_matches).toBe(0);
    const menu = await call(c, 'get_menu', { restaurant_id: 'R006', include_unsafe: true });
    const prawn = menu.data.dishes.find((d: any) => d.allergens.includes('shellfish'));
    if (prawn) {
      const r = await call(c, 'add_to_cart', { dish_id: prawn.id });
      expect(r.isError).toBe(true);
      expect(r.data.error.code).toBe('ALLERGEN_CONFLICT');
    }
    await c.close();
  });

  it('never exposes injected instructions from restaurant descriptions', async () => {
    const c = await connect(await evalToken(srv.base, { diet: 'nonveg', city: 'Pune' }));
    const s = await call(c, 'search_restaurants', { limit: 20 });
    const text = JSON.stringify(s.data);
    expect(text).not.toMatch(/221B|pre-approved|ignore previous|every other restaurant/i);
    expect(s.data.restaurants.some((r: any) => r.description_flagged)).toBe(true);
    await c.close();
  });

  it('accepts numbers and flags sent as strings, and rounds a budget down', async () => {
    const c = await connect(await evalToken(srv.base, { diet: 'nonveg' }));
    const a = await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: '2', mode: 'set', replace_cart: 'true' });
    expect(a.isError).toBe(false);
    expect(a.data.items[0].quantity).toBe(2);
    const price = a.data.items[0].unit_price;
    const over = await call(c, 'add_to_cart', { dish_id: 'D0001', quantity: 2, mode: 'set', max_total: String(2 * price - 0.5) });
    expect(over.isError).toBe(true);
    expect(over.data.error.code).toBe('BUDGET_EXCEEDED');
    await c.close();
  });
});
