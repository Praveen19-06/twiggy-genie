import express, { type NextFunction, type Request, type Response } from 'express';
import { LlmUnavailableError } from '../agent/llm.js';
import cors from 'cors';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { TwiggyError } from '../domain/errors.js';
import { bearer, createEvalUser, createMcpToken, login, publicProfile, signup, updateProfile, userFromToken, type User } from '../domain/users.js';
import { getMenu, searchRestaurants } from '../domain/catalog.js';
import { addToCart, cancelOrder, clearCart, listOrders, LOOKBACK_MS, orderChangesSince, orderHistory, placeOrder, previewOrder, trackOrder, viewCart } from '../domain/orders.js';
import { closeGroup, guestAdd, guestRemove, guestView, hostGroup, startGroup } from '../domain/groups.js';
import { handleMcp } from '../mcp/http.js';
import { genieChat, getConversation } from '../agent/genie.js';

declare global { namespace Express { interface Request { user?: User } } }

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = bearer(req.headers.authorization) ?? (typeof req.query.token === 'string' ? req.query.token : null);
    const user = await userFromToken(token);
    if (!user) throw new TwiggyError('UNAUTHORIZED', 'missing or invalid bearer token');
    req.user = user;
    next();
  } catch (e) { next(e); }
}

const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v));
const bool = (v: unknown) => (v === undefined ? undefined : v === 'true' || v === '1');
const list = (v: unknown) => (v === undefined ? undefined : String(v).split(',').map((s) => s.trim()).filter(Boolean));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'] }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (_req, res) => { res.json({ ok: true }); });

  // ---- MCP ---------------------------------------------------------------------------------------
  app.all('/mcp', wrap(handleMcp));

  // ---- Auth & profile ------------------------------------------------------------------------------
  app.post('/api/auth/signup', wrap(async (req, res) => {
    const { email, password, ...profile } = req.body ?? {};
    const out = await signup(email, password, profile);
    res.status(201).json({ token: out.token, user: publicProfile(out.user) });
  }));
  app.post('/api/auth/login', wrap(async (req, res) => {
    const out = await login(req.body?.email, req.body?.password);
    res.json({ token: out.token, user: publicProfile(out.user) });
  }));
  app.get('/api/me', requireAuth, (req, res) => { res.json(publicProfile(req.user!)); });
  app.patch('/api/me', requireAuth, wrap(async (req, res) => {
    const { name, diet, allergens, budget, city, address_line, lat, lng } = req.body ?? {};
    res.json(publicProfile(await updateProfile(req.user!, { name, diet, allergens, budget, city, address_line, lat, lng })));
  }));
  app.post('/api/me/mcp-token', requireAuth, wrap(async (req, res) => {
    res.status(201).json({ token: await createMcpToken(req.user!), mcp_url: `${config.publicBaseUrl}/mcp` });
  }));

  // Required contract for automated tests: fresh user with the given profile -> MCP bearer token.
  app.post('/api/eval/token', wrap(async (req, res) => {
    if (!config.evalTokenEnabled) throw new TwiggyError('NOT_FOUND', 'eval tokens are disabled');
    const { diet, allergens, city, budget, name, address_line, lat, lng } = req.body ?? {};
    if (allergens !== undefined && !Array.isArray(allergens)) throw new TwiggyError('BAD_REQUEST', 'allergens must be an array');
    const out = await createEvalUser({ diet, allergens, city, budget, name, address_line, lat, lng });
    res.status(201).json({ token: out.token, user: publicProfile(out.user), mcp_url: `${config.publicBaseUrl}/mcp` });
  }));

  // ---- Commerce API ------------------------------------------------------------------------------
  app.get('/api/restaurants', requireAuth, wrap(async (req, res) => {
    const x = req.query;
    res.json(await searchRestaurants(req.user!, {
      query: x.query as string | undefined, city: x.city as string | undefined, cuisine: x.cuisine as string | undefined,
      diet: x.diet as string | undefined, veg_only: bool(x.veg_only), max_price: num(x.max_price), min_rating: num(x.min_rating),
      max_eta_minutes: num(x.max_eta_minutes), min_spice: num(x.min_spice), max_spice: num(x.max_spice),
      avoid_allergens: list(x.avoid_allergens), include_closed: bool(x.include_closed), sort_by: x.sort_by as any, limit: num(x.limit),
    }));
  }));
  app.get('/api/restaurants/:id/menu', requireAuth, wrap(async (req, res) => {
    const x = req.query;
    res.json(await getMenu(req.user!, req.params.id, {
      only_safe: !bool(x.include_unsafe), diet: x.diet as string | undefined, avoid_allergens: list(x.avoid_allergens),
      max_price: num(x.max_price), min_spice: num(x.min_spice), max_spice: num(x.max_spice), query: x.query as string | undefined,
    }));
  }));
  app.get('/api/cart', requireAuth, wrap(async (req, res) => { res.json(await viewCart(req.user!)); }));
  app.post('/api/cart/items', requireAuth, wrap(async (req, res) => { res.json(await addToCart(req.user!, req.body ?? {})); }));
  app.delete('/api/cart', requireAuth, wrap(async (req, res) => { await clearCart(req.user!); res.json(await viewCart(req.user!)); }));
  app.post('/api/orders/preview', requireAuth, wrap(async (req, res) => { res.json(await previewOrder(req.user!, req.body ?? {})); }));
  app.post('/api/orders', requireAuth, wrap(async (req, res) => { res.status(201).json(await placeOrder(req.user!, req.body ?? {})); }));
  app.get('/api/orders', requireAuth, wrap(async (req, res) => { res.json(await listOrders(req.user!)); }));
  app.get('/api/orders/history', requireAuth, wrap(async (req, res) => { res.json(await orderHistory(req.user!)); }));

  // ---- Group orders: the host needs a login, friends only need the link ----------------------------
  app.get('/api/group', requireAuth, wrap(async (req, res) => { res.json({ group: await hostGroup(req.user!) }); }));
  app.post('/api/group', requireAuth, wrap(async (req, res) => { res.status(201).json({ group: await startGroup(req.user!, req.body?.restaurant_id) }); }));
  app.delete('/api/group', requireAuth, wrap(async (req, res) => { await closeGroup(req.user!); res.json({ group: null }); }));
  // POST so the friend's private key stays out of URLs and logs.
  app.post('/api/group/:code/view', wrap(async (req, res) => { res.json(await guestView(req.params.code, req.body ?? {})); }));
  app.post('/api/group/:code/add', wrap(async (req, res) => { res.json(await guestAdd(req.params.code, req.body ?? {})); }));
  app.post('/api/group/:code/remove', wrap(async (req, res) => { res.json(await guestRemove(req.params.code, req.body ?? {})); }));

  // Live order updates (G3). EventSource can't send headers, so the token may come as ?token=.
  app.get('/api/orders/events', requireAuth, (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 2000\n\n'); // the browser reconnects 2 s after the stream ends
    const uid = req.user!.id;
    // Each check reads orders changed since the previous one, looking back LOOKBACK_MS more to catch writes
    // that commit late; `sent` (order id -> status and update time) drops what this listener already has.
    // The event id carries the cursor plus the recently sent statuses, and the browser sends it back as
    // Last-Event-ID when it reconnects, so a new connection (or another server instance) resumes exactly:
    // nothing missed, nothing repeated.
    const sent = new Map<string, { status: string; at: number }>();
    let cursor: number | null = null;
    const resume = String(req.headers['last-event-id'] ?? '');
    const m = /^(\d+(?:\.\d+)?)\|(.*)$/.exec(resume);
    if (m) {
      cursor = Number(m[1]);
      for (const pair of m[2].split(',').filter(Boolean)) {
        const [id, status, at] = pair.split(':');
        if (id && status && Number(at)) sent.set(id, { status, at: Number(at) });
      }
    }
    const eventId = () => `${cursor}|${[...sent].filter(([, v]) => v.at > (cursor ?? 0) - LOOKBACK_MS).map(([k, v]) => `${k}:${v.status}:${v.at}`).join(',')}`;
    let closed = false;
    let busy = false;
    const started = Date.now();
    const finish = () => { if (closed) return; closed = true; clearInterval(poll); clearInterval(ping); res.end(); };
    const check = async () => {
      if (closed || busy) return;
      busy = true;
      try {
        const fresh = cursor === null;
        const out = await orderChangesSince(uid, fresh ? null : cursor! - LOOKBACK_MS);
        cursor = out.now_ms;
        for (const { order: o, updated_ms } of out.changes) {
          if (sent.get(o.order_id)?.status === o.status) continue;
          sent.set(o.order_id, { status: o.status, at: updated_ms });
          // A new listener already has the current state (it just loaded it); only later changes are news.
          if (!fresh && !closed) res.write(`id: ${eventId()}\nevent: order\ndata: ${JSON.stringify(o)}\n\n`);
        }
        if (!closed) res.write(`id: ${eventId()}\n: tick\n\n`);
      } catch (e) {
        console.warn('order events:', e instanceof Error ? e.message : e);
      } finally {
        busy = false;
      }
      if (config.sseMaxSeconds > 0 && Date.now() - started > config.sseMaxSeconds * 1000) finish();
    };
    const poll = setInterval(check, 2000);
    const ping = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 20000);
    req.on('close', finish);
    void check();
  });
  app.get('/api/orders/:id', requireAuth, wrap(async (req, res) => { res.json(await trackOrder(req.user!, req.params.id)); }));
  app.post('/api/orders/:id/cancel', requireAuth, wrap(async (req, res) => { res.json(await cancelOrder(req.user!, req.params.id)); }));

  // ---- Genie ---------------------------------------------------------------------------------------
  app.post('/api/genie/chat', requireAuth, wrap(async (req, res) => {
    const message = String(req.body?.message ?? '').trim();
    if (!message) throw new TwiggyError('BAD_REQUEST', 'message required');
    if (message.length > 2000) throw new TwiggyError('BAD_REQUEST', 'message too long');
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const token = bearer(req.headers.authorization)!;
    try {
      await genieChat({ user: req.user!, token, conversationId: req.body?.conversation_id, message, emit: send });
    } catch (e) {
      // Never show raw provider errors (JSON, quota ids) to users; log them for us instead.
      console.error('genie chat failed:', e instanceof Error ? e.message : e);
      const friendly = e instanceof LlmUnavailableError ? e.message
        : 'Genie could not reach its AI model just now. Please try again in a minute. Your cart and orders are safe.';
      send('error', { message: friendly, code: e instanceof LlmUnavailableError ? 'LLM_UNAVAILABLE' : 'LLM_ERROR' });
    }
    res.end();
  }));
  app.get('/api/genie/conversations/:id', requireAuth, wrap(async (req, res) => { res.json(await getConversation(req.user!, req.params.id)); }));

  // ---- Web app ---------------------------------------------------------------------------------------
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDist = [path.join(here, '../../web/dist'), path.join(here, '../../../web/dist')].find((p) => existsSync(p));
  if (webDist) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api\/|mcp).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof TwiggyError) { res.status(err.status).json(err.toJSON()); return; }
    if ((err as any)?.type === 'entity.parse.failed') { res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'invalid JSON body' } }); return; }
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'internal error' } });
  });
  return app;
}
