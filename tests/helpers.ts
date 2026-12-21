import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { seed } from '../src/db/seed.js';
import { createApp } from '../src/http/app.js';
import { pool } from '../src/db/pool.js';

export async function startTestServer() {
  await seed();
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, '127.0.0.1', () => resolve(s)); });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    async close() { await new Promise((r) => server.close(r)); },
  };
}

export async function api(base: string, method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}

export async function evalToken(base: string, profile: Record<string, unknown>) {
  const r = await api(base, 'POST', '/api/eval/token', undefined, profile);
  if (r.status !== 201) throw new Error(`eval token failed: ${JSON.stringify(r.body)}`);
  return r.body.token as string;
}

export { pool };
