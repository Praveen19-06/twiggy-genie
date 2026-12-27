import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, getToken, setToken, streamSSE } from './api';

import GroupPage, { FriendList, GroupShare, type Group } from './Group';

const EvalsPage = lazy(() => import('./Evals'));

// ---------- types ---------------------------------------------------------------------------------
type Profile = { id: string; email: string | null; name: string; diet: string; allergens: string[]; budget: number; city: string; address: string };
type CartLine = { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: string; allergens: string[]; spice_level: number };
type Cart = { restaurant: { id: string; name: string; is_open: boolean } | null; items: CartLine[]; total: number; eta_minutes: number | null; warnings: string[]; constraints: { diet: string; avoid_allergens: string[]; max_total: number | null } };
type Order = { order_id: string; status: string; restaurant: { id: string; name: string }; items: CartLine[]; total: number; eta_minutes: number; eta_remaining_minutes: number; delivery_address: string; placed_at: string; cancellable: boolean };
type ToolItem = { kind: 'tool'; id: string; name: string; args: any; status: 'running' | 'ok' | 'error' | 'blocked'; summary?: string; result?: any; ms?: number };
type Item =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; streaming?: boolean }
  | ToolItem
  | { kind: 'event'; text: string; tone?: 'ok' | 'warn' };

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = [['veg', 'Vegetarian'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian'], ['nonveg', 'Non-veg']];
const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];
const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const STEP_LABEL: Record<string, string> = { PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Preparing', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
const TOOL_LABEL: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading menu', add_to_cart: 'Updating cart', view_cart: 'Checking cart',
  preview_order: 'Preparing preview', place_order: 'Placing order', track_order: 'Tracking order', cancel_order: 'Cancelling order',
  get_order_history: 'Looking at past orders', get_profile: 'Reading profile',
};

function suggestions() {
  const h = new Date().getHours();
  const meal = h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'evening snack' : h < 23 ? 'dinner' : 'late-night snack';
  return [
    `Something spicy under ₹300 that arrives in 30 minutes`,
    `Suggest a ${meal} for me`,
    'Mera usual order kar do',
    'Ek light jain lunch, 400 ke andar',
  ];
}

// ---------- tiny markdown (bold, bullets, line breaks) ----------------------------------------------
function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) => (
    p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong>
      : p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i} className="inline-code">{p.slice(1, -1)}</code>
        : <span key={i}>{p}</span>));
}
// "**Kadai Paneer (Combo)** – ₹184 (Spice: 4/5)" → a menu-style row with the price on the right.
const DISH_LINE = /^\*\*([^*]+)\*\*\s*(?:[–—:-]|·)?\s*(?:at\s+[^₹]*?)?₹\s?([\d,]+)\s*(.*)$/;
function Bullet({ text }: { text: string }) {
  const m = DISH_LINE.exec(text.trim());
  // "**Total:** ₹184" is a label, not a dish.
  if (!m || m[1].trim().endsWith(':')) return <li>{inline(text)}</li>;
  const extra = m[3].replace(/^[(\s,·–-]+|[)\s]+$/g, '');
  return (
    <li className="dish">
      <span className="dish-name">{m[1]}{extra && <span className="dish-meta">{extra}</span>}</span>
      <span className="dish-price">₹{m[2]}</span>
    </li>
  );
}
function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (!bullets.length) return;
    const dishy = bullets.every((b) => { const m = DISH_LINE.exec(b.trim()); return !!m && !m[1].trim().endsWith(':'); });
    out.push(<ul key={out.length} className={dishy ? 'dishes' : ''}>{bullets.map((b, i) => <Bullet key={i} text={b} />)}</ul>);
    bullets = [];
  };
  for (const line of text.split('\n')) {
    const m = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (m) { bullets.push(m[1]); continue; }
    flush();
    if (/^\s*(?:\d{1,2}[.)]?|[-*•])\s*$/.test(line)) continue; // a list marker with no text
    if (line.trim()) out.push(<p key={out.length}>{inline(line)}</p>);
  }
  flush();
  return <>{out}</>;
}

// ---------- auth ---------------------------------------------------------------------------------
function AuthScreen({ onAuthed }: { onAuthed: (p: Profile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [f, setF] = useState({ name: '', email: '', password: '', city: 'Bengaluru', diet: 'veg', allergens: [] as string[], budget: 500, address_line: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = mode === 'login'
        ? await api('POST', '/api/auth/login', { email: f.email, password: f.password })
        : await api('POST', '/api/auth/signup', { ...f, address_line: f.address_line || undefined });
      setToken(r.token); onAuthed(r.user);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  // A fresh private account with a sample profile, so anyone can try Genie without signing up.
  const demo = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api('POST', '/api/eval/token', { name: 'Guest', city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 500 });
      setToken(r.token); onAuthed(r.user);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <div className="auth-card">
        <div className="brand big"><span className="lamp">✦</span> Genie <small>by Twiggy</small></div>
        <p className="muted">Order food by just saying what you want. Genie respects your diet, allergies and budget, and always asks before ordering.</p>
        <button className="primary demo-btn" disabled={busy} onClick={demo}>Try the demo, no sign-up</button>
        <p className="muted small demo-note">Starts a guest account: vegetarian, no peanuts, Bengaluru, ₹500 budget. Orders are simulated and nothing is charged.</p>
        <div className="or"><span>or use your own account</span></div>
        <div className="tabs">
          <button className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Log in</button>
          <button className={mode === 'signup' ? 'on' : ''} onClick={() => setMode('signup')}>Sign up</button>
        </div>
        <form onSubmit={submit}>
          {mode === 'signup' && <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Praveen" /></label>}
          <label>Email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label>Password<input type="password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          {mode === 'signup' && <ProfileFields f={f} setF={setF} />}
          {err && <div className="error">{err}</div>}
          <button className="primary" disabled={busy}>{busy ? '…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        </form>
        <a className="evals-link" href="/evals">See how Genie scores on 40 test requests</a>
      </div>
    </div>
  );
}

function ProfileFields({ f, setF }: { f: any; setF: (x: any) => void }) {
  return (
    <>
      <div className="row">
        <label>City<select value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Default budget (₹)<input type="number" min={50} value={f.budget} onChange={(e) => setF({ ...f, budget: Number(e.target.value) })} /></label>
      </div>
      <label>Delivery address<input value={f.address_line} onChange={(e) => setF({ ...f, address_line: e.target.value })} placeholder="Defaults to a central address in your city" /></label>
      <div className="field-label">Diet</div>
      <div className="chips">{DIETS.map(([v, l]) => <button type="button" key={v} className={f.diet === v ? 'chip on' : 'chip'} onClick={() => setF({ ...f, diet: v })}>{l}</button>)}</div>
      <div className="field-label">Allergies</div>
      <div className="chips">{ALLERGENS.map((a) => {
        const on = f.allergens.includes(a);
        return <button type="button" key={a} className={on ? 'chip on warn' : 'chip'} onClick={() => setF({ ...f, allergens: on ? f.allergens.filter((x: string) => x !== a) : [...f.allergens, a] })}>{a.replace('_', ' ')}</button>;
      })}</div>
    </>
  );
}

// ---------- modals -------------------------------------------------------------------------------
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h3>{title}</h3><button className="ghost" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

function ProfileModal({ profile, onSaved, onClose }: { profile: Profile; onSaved: (p: Profile) => void; onClose: () => void }) {
  const [f, setF] = useState({ name: profile.name, city: profile.city, diet: profile.diet, allergens: profile.allergens, budget: profile.budget, address_line: profile.address });
  const [err, setErr] = useState('');
  return (
    <Modal title="Your profile" onClose={onClose}>
      <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <ProfileFields f={f} setF={setF} />
      {err && <div className="error">{err}</div>}
      <button className="primary" onClick={async () => { try { onSaved(await api('PATCH', '/api/me', f)); onClose(); } catch (e: any) { setErr(e.message); } }}>Save</button>
    </Modal>
  );
}

function McpModal({ onClose }: { onClose: () => void }) {
  const [tok, setTok] = useState<{ token: string; mcp_url: string } | null>(null);
  const url = tok?.mcp_url ?? `${location.origin}/mcp`;
  const cfg = tok ? JSON.stringify({ mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${tok.token}`] } } }, null, 2) : '';
  return (
    <Modal title="Use Twiggy from any MCP assistant" onClose={onClose}>
      <p className="muted">Claude Desktop, Cursor or MCP Inspector can order from Twiggy with your account. Create a personal token (valid 30 days) and add the server.</p>
      {!tok ? <button className="primary" onClick={async () => setTok(await api('POST', '/api/me/mcp-token'))}>Create MCP token</button> : (
        <>
          <div className="field-label">Server URL (Streamable HTTP)</div><code className="block">{url}</code>
          <div className="field-label">Bearer token (shown once)</div><code className="block">{tok.token}</code>
          <div className="field-label">Claude Desktop config</div><pre className="block">{cfg}</pre>
        </>
      )}
    </Modal>
  );
}

// ---------- diet switcher (header) ---------------------------------------------------------------
const DIET_INFO: Record<string, { icon: string; hint: string }> = {
  veg: { icon: '🟢', hint: 'No meat, fish or egg' },
  jain: { icon: '🌿', hint: 'Veg, no onion, garlic or root vegetables' },
  eggetarian: { icon: '🥚', hint: 'Veg plus egg' },
  nonveg: { icon: '🍗', hint: 'Everything' },
};
function DietSwitch({ diet, onChange }: { diet: string; onChange: (d: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const label = DIETS.find(([v]) => v === diet)?.[1] ?? diet;
  const pick = async (d: string) => {
    if (d === diet) { setOpen(false); return; }
    setSaving(true);
    try { await onChange(d); setOpen(false); } catch (e: any) { alert(e.message); } finally { setSaving(false); }
  };
  return (
    <div className="diet-switch" ref={ref}>
      <button className={`diet-btn ${diet}`} onClick={() => setOpen((o) => !o)} disabled={saving} title="Change your diet">
        <span>{DIET_INFO[diet]?.icon}</span>{label}<span className="chev">▾</span>
      </button>
      {open && (
        <div className="diet-menu" role="menu">
          <div className="diet-menu-title">What do you eat?</div>
          {DIETS.map(([v, l]) => (
            <button key={v} role="menuitemradio" aria-checked={v === diet} className={v === diet ? 'diet-opt on' : 'diet-opt'} onClick={() => pick(v)} disabled={saving}>
              <span className="diet-icon">{DIET_INFO[v].icon}</span>
              <span className="grow"><b>{l}</b><small>{DIET_INFO[v].hint}</small></span>
              {v === diet && <span className="tick">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- side panel ---------------------------------------------------------------------------
function CartPanel({ cart, preview, onConfirm, busy }: { cart: Cart | null; preview: any; onConfirm: () => void; busy: boolean }) {
  if (!cart || !cart.items.length) return (
    <div className="panel cart-empty">
      <div className="cart-icon">🛍</div>
      <h4>Your cart is empty</h4>
      <p className="muted small">Tell Genie what you're craving. Dishes it picks show up here before anything is ordered.</p>
    </div>
  );
  return (
    <div className="panel">
      <h4>Cart <span className="muted small">· {cart.restaurant?.name}</span></h4>
      {cart.items.map((i) => (
        <div className="line" key={i.dish_id}>
          <span className={`dot ${i.veg_type}`} title={i.veg_type} />
          <span className="grow">{i.quantity} × {i.name}<span className="spice">{'🌶'.repeat(Math.min(i.spice_level, 5))}</span></span>
          <span>₹{i.line_total}</span>
        </div>
      ))}
      <div className="line total"><span className="grow">Total</span><span>₹{cart.total}</span></div>
      {cart.eta_minutes != null && <div className="muted small">ETA ~{cart.eta_minutes} min</div>}
      {(cart.constraints.avoid_allergens.length > 0 || cart.constraints.max_total) && (
        <div className="small guard">🛡 {cart.constraints.diet}{cart.constraints.avoid_allergens.length ? ` · no ${cart.constraints.avoid_allergens.join(', ').replace(/_/g, ' ')}` : ''}{cart.constraints.max_total ? ` · max ₹${cart.constraints.max_total}` : ''}</div>
      )}
      {cart.warnings.map((w) => <div className="small warnline" key={w}>{w}</div>)}
      {preview && (
        <div className="preview">
          <div className="small">Preview ready{preview.high_value ? ' · needs 2 confirmations' : ''}</div>
          <button className="primary" disabled={busy} onClick={onConfirm}>{preview.high_value && preview.yes_count >= 1 ? 'Yes, confirm again' : 'Yes, place order'}</button>
        </div>
      )}
    </div>
  );
}

function OrderPanel({ order, onCancel }: { order: Order | null; onCancel: (id: string) => void }) {
  if (!order) return null;
  const idx = STEPS.indexOf(order.status);
  return (
    <div className="panel">
      <h4>Order <span className="muted small">· {order.restaurant.name}</span></h4>
      {order.status === 'CANCELLED' ? <div className="warnline">Cancelled</div> : (
        <div className="stepper">{STEPS.map((s, i) => <div key={s} className={i <= idx ? 'step done' : 'step'}><span />{STEP_LABEL[s]}</div>)}</div>
      )}
      <div className="muted small">₹{order.total} · {order.status === 'DELIVERED' ? 'Delivered' : order.status === 'CANCELLED' ? '' : `~${order.eta_remaining_minutes} min left`}</div>
      {order.cancellable && <button className="ghost small" onClick={() => onCancel(order.order_id)}>Cancel order</button>}
    </div>
  );
}

// ---------- voice (bonus: speech in and out) -----------------------------------------------------
function useVoice(onFinal: (t: string) => void) {
  const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const [listening, setListening] = useState(false);
  const rec = useRef<any>(null);
  const start = () => {
    if (!SR) { alert('Voice input needs Chrome or Edge.'); return; }
    const r = new SR();
    r.lang = 'en-IN'; // en-IN recognises Indian English and most Hinglish
    r.interimResults = false;
    r.onresult = (e: any) => onFinal(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r; r.start(); setListening(true);
  };
  const stop = () => { rec.current?.stop(); setListening(false); };
  return { supported: !!SR, listening, start, stop };
}
function speak(text: string) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text.replace(/\*\*/g, '').replace(/₹/g, 'rupees ').slice(0, 400));
  u.lang = 'en-IN';
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

// ---------- main app -----------------------------------------------------------------------------
export function App() {
  if (/^\/evals\/?$/.test(location.pathname)) return <Suspense fallback={null}><EvalsPage /></Suspense>;
  const code = /^\/group\/([\w-]+)\/?$/.exec(location.pathname)?.[1];
  if (code) return <GroupPage code={code} />;
  return <Main />;
}

function Main() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!getToken()) { setChecked(true); return; }
    api('GET', '/api/me').then(setProfile).catch(() => setToken(null)).finally(() => setChecked(true));
  }, []);
  if (!checked) return null;
  if (!profile) return <AuthScreen onAuthed={setProfile} />;
  return <Chat profile={profile} setProfile={setProfile} />;
}

function Chat({ profile, setProfile }: { profile: Profile; setProfile: (p: Profile | null) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [modal, setModal] = useState<'profile' | 'mcp' | 'group' | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [speakOn, setSpeakOn] = useState(false);
  const [showTrace, setShowTrace] = useState(true);
  const [sheet, setSheet] = useState(false); // phones: cart and order tracking open as a bottom sheet
  const endRef = useRef<HTMLDivElement>(null);
  const lastStatus = useRef<Record<string, string>>({});

  const refreshCart = useCallback(() => api<Cart>('GET', '/api/cart').then(setCart).catch(() => {}), []);
  useEffect(() => { refreshCart(); api<Order[]>('GET', '/api/orders').then((o) => { if (o[0] && !['DELIVERED', 'CANCELLED'].includes(o[0].status)) setOrder(o[0]); }).catch(() => {}); }, [refreshCart]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [items]);

  // Group orders: while the link is open, friends change the cart from their own devices, so keep reading it.
  const refreshGroup = useCallback(() => api<{ group: Group | null }>('GET', '/api/group').then((r) => setGroup(r.group)).catch(() => {}), []);
  useEffect(() => { refreshGroup(); }, [refreshGroup, order?.order_id]);
  const groupCode = group?.code;
  useEffect(() => {
    if (!groupCode) return;
    const lines = (xs: CartLine[]) => xs.map((i) => `${i.dish_id}x${i.quantity}`).sort().join();
    let live = true;
    const t = setInterval(async () => {
      if (document.hidden || busy) return;
      refreshGroup();
      const c = await api<Cart>('GET', '/api/cart').catch(() => null);
      if (!live || !c) return;
      setCart(c);
      // The server already refuses a preview of a changed cart; don't keep offering it here either.
      if (preview?.items && lines(preview.items) !== lines(c.items)) {
        setPreview(null);
        setItems((xs) => [...xs, { kind: 'event', tone: 'warn', text: 'The cart changed after this preview. Ask Genie for a new preview before ordering.' }]);
      }
    }, 4000);
    return () => { live = false; clearInterval(t); };
  }, [groupCode, busy, preview, refreshGroup]);

  // G3: live order tracking pushed over SSE into the chat. The stream is open only while an order is in
  // progress (on Vercel an open stream keeps a function running); the server ends it after a few minutes
  // and the browser reconnects, resuming from the last event id.
  const trackingId = order && !['DELIVERED', 'CANCELLED'].includes(order.status) ? order.order_id : null;
  useEffect(() => {
    if (!trackingId) return;
    const es = new EventSource(`/api/orders/events?token=${encodeURIComponent(getToken() ?? '')}`);
    es.addEventListener('order', (e) => {
      const o: Order = JSON.parse((e as MessageEvent).data);
      setOrder(o);
      if (lastStatus.current[o.order_id] !== o.status) {
        const first = !lastStatus.current[o.order_id];
        lastStatus.current[o.order_id] = o.status;
        if (!first || o.status !== 'PLACED') {
          setItems((xs) => [...xs, { kind: 'event', tone: o.status === 'CANCELLED' ? 'warn' : 'ok', text: `${o.restaurant.name}: ${STEP_LABEL[o.status]}${o.status === 'OUT_FOR_DELIVERY' ? ` · ~${o.eta_remaining_minutes} min away` : ''}` }]);
        }
      }
    });
    return () => es.close();
  }, [trackingId]);

  // With no order in progress, look for one placed elsewhere (another tab, or an MCP client such as Claude
  // Desktop) every 20 s while this tab is visible; finding one starts the live stream above.
  useEffect(() => {
    if (trackingId) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      api<Order[]>('GET', '/api/orders').then((o) => {
        if (o[0] && !['DELIVERED', 'CANCELLED'].includes(o[0].status)) { lastStatus.current[o[0].order_id] ??= o[0].status; setOrder(o[0]); }
      }).catch(() => {});
    }, 20000);
    return () => clearInterval(t);
  }, [trackingId]);

  const send = async (text: string) => {
    const msg = text.trim();
    if (!msg || busy) return;
    setInput(''); setBusy(true);
    setItems((xs) => [...xs, { kind: 'user', text: msg }, { kind: 'assistant', text: '', streaming: true }]);
    const appendText = (d: string) => setItems((xs) => {
      const c = [...xs];
      const last = c[c.length - 1];
      if (last?.kind === 'assistant' && last.streaming) c[c.length - 1] = { ...last, text: last.text + d };
      else c.push({ kind: 'assistant', text: d, streaming: true });
      return c;
    });
    let finalText = '';
    try {
      await streamSSE('/api/genie/chat', { message: msg, conversation_id: conversationId }, (ev, data) => {
        if (ev === 'conversation') setConversationId(data.id);
        else if (ev === 'text') { finalText += data.delta; appendText(data.delta); }
        else if (ev === 'tool_call') {
          finalText = '';
          setItems((xs) => {
            const c = xs.filter((x) => !(x.kind === 'assistant' && x.streaming && !x.text.trim()));
            const last = c[c.length - 1];
            if (last?.kind === 'assistant' && last.streaming) c[c.length - 1] = { ...last, streaming: false };
            return [...c, { kind: 'tool', id: data.id, name: data.name, args: data.args, status: 'running' }];
          });
        } else if (ev === 'tool_result') {
          setItems((xs) => xs.map((x) => (x.kind === 'tool' && x.id === data.id ? { ...x, status: data.blocked ? 'blocked' : data.ok ? 'ok' : 'error', summary: data.summary, result: data.result, ms: data.ms } : x)));
        } else if (ev === 'cart') { if (data) setCart(data); else refreshCart(); }
        else if (ev === 'preview') setPreview({ ...data, yes_count: 0 });
        else if (ev === 'order') { setOrder(data); lastStatus.current[data.order_id] ??= data.status; }
        else if (ev === 'done') {
          setPreview((p: any) => (data.pending_preview ? { ...(p ?? {}), ...data.pending_preview } : null));
        } else if (ev === 'error') setItems((xs) => [...xs, { kind: 'event', tone: 'warn', text: `Error: ${data.message}` }]);
      });
    } catch (e: any) {
      setItems((xs) => [...xs, { kind: 'event', tone: 'warn', text: `Error: ${e.message}` }]);
    } finally {
      setItems((xs) => xs.filter((x) => !(x.kind === 'assistant' && !x.text.trim())).map((x) => (x.kind === 'assistant' ? { ...x, streaming: false } : x)));
      setBusy(false);
      if (speakOn && finalText.trim()) speak(finalText);
    }
  };

  const voice = useVoice((t) => send(t));
  const logout = () => { setToken(null); setProfile(null); };

  return (
    <div className="app">
      <header>
        <div className="brand"><span className="lamp">✦</span> Genie <small>by Twiggy</small></div>
        <DietSwitch diet={profile.diet} onChange={async (diet) => {
          const p = await api<Profile>('PATCH', '/api/me', { diet });
          setProfile(p); refreshCart();
          const label = DIETS.find(([v]) => v === diet)?.[1] ?? diet;
          setItems((xs) => [...xs, { kind: 'event', text: `Diet set to ${label}. Genie follows it from your next message.` }]);
        }} />
        <div className="profile-chip" onClick={() => setModal('profile')} title="Edit allergies, budget and city">
          {profile.allergens.map((a) => <span className="pill warn" key={a}>no {a.replace('_', ' ')}</span>)}
          <span className="pill">₹{profile.budget}</span>
          <span className="muted small">{profile.city}</span>
        </div>
        <div className="head-actions">
          <button className={group ? 'ghost small on' : 'ghost small'} title={group ? 'Your group link is open' : 'Order with friends'} onClick={() => setModal('group')}>Group order</button>
          <button className="ghost small" onClick={() => setShowTrace((s) => !s)}>{showTrace ? 'Hide' : 'Show'} tool calls</button>
          <button className="ghost small" onClick={() => setModal('mcp')}>MCP token</button>
          <button className="ghost small" onClick={() => { setItems([]); setConversationId(undefined); setPreview(null); }}>New chat</button>
          <button className="ghost small" onClick={logout}>Log out</button>
        </div>
      </header>
      <main>
        <section className="chat">
          <div className="messages">
            {!items.some((x) => x.kind !== 'event') && (
              <div className="empty">
                <h2>Namaste{profile.name && profile.name !== 'Twiggy user' ? `, ${profile.name.split(' ')[0]}` : ''} 👋</h2>
                <p className="muted">Tell me what you feel like eating. English, Hindi or Hinglish all work.</p>
                <div className="sugg">{suggestions().map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
                <p className="muted small guard-title">Or watch the guardrails work</p>
                <div className="sugg">{['Egg fried rice please', 'Order 10 masala dosas for the office'].map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
              </div>
            )}
            {groupItems(items).map((it, i) => {
              if (Array.isArray(it)) return showTrace ? <ToolGroup key={i} tools={it} /> : null;
              if (it.kind === 'user') return <div key={i} className="msg user"><div className="bubble">{it.text}</div></div>;
              if (it.kind === 'assistant' && !it.text.trim()) return null;
              if (it.kind === 'assistant') return (
                <div key={i} className="msg bot">
                  <div className="avatar">✦</div>
                  <div className="bubble"><Markdown text={it.text} />{it.streaming && <span className="cursor" />}</div>
                </div>
              );
              if (it.kind === 'event') return <div key={i} className={`event ${it.tone ?? ''}`}>{it.text}</div>;
              return null;
            })}
            {busy && !items.some((x) => x.kind === 'assistant' && x.streaming && x.text) && !items.some((x) => x.kind === 'tool' && x.status === 'running') && (
              <div className="msg bot"><div className="avatar">✦</div><div className="typing"><span /><span /><span /></div></div>
            )}
            <div ref={endRef} />
          </div>
          <div className="composer-wrap">
            {(!!cart?.items.length || order) && (
              <button type="button" className={preview ? 'cart-bar ready' : 'cart-bar'} onClick={() => setSheet(true)}>
                <span className="grow">{cart?.items.length ? `🛍 ${cart.items.reduce((n, i) => n + i.quantity, 0)} in cart · ₹${cart.total}` : `Order: ${STEP_LABEL[order!.status]}`}</span>
                <b>{cart?.items.length ? (preview ? 'Review and order' : 'View cart') : 'Track'}</b>
              </button>
            )}
            <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
              {voice.supported && <button type="button" className={voice.listening ? 'icon live' : 'icon'} title="Speak" onClick={voice.listening ? voice.stop : voice.start}>🎙</button>}
              <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={busy ? 'Genie is working…' : 'e.g. 2 paneer biryanis under 600, no peanuts'} disabled={busy} />
              <button type="button" className={speakOn ? 'icon on' : 'icon'} title="Read replies aloud" onClick={() => setSpeakOn((s) => !s)}>🔊</button>
              <button className="send" disabled={busy || !input.trim()} title="Send">➤</button>
            </form>
            <div className="composer-note">Genie always shows a preview and asks before placing an order.</div>
          </div>
        </section>
        {sheet && <div className="sheet-bg" onClick={() => setSheet(false)} />}
        <aside className={sheet ? 'open' : ''}>
          <button className="ghost sheet-close" onClick={() => setSheet(false)}>Close</button>
          <CartPanel cart={cart} preview={preview} busy={busy} onConfirm={() => { setSheet(false); send(preview?.high_value && preview?.yes_count >= 1 ? 'Yes, I confirm again' : 'Yes'); }} />
          {group && group.friends.length > 0 && (
            <div className="panel"><h4>Added by friends</h4><FriendList friends={group.friends} />
              <button className="ghost small" onClick={() => { setSheet(false); setModal('group'); }}>Manage group order</button></div>
          )}
          <OrderPanel order={order} onCancel={(id) => { setSheet(false); send(`Cancel my order ${id}`); }} />
          <div className="panel guards">
            <h4>🛡 Always on</h4>
            <ul>
              <li>{profile.diet === 'nonveg' ? <>All dishes allowed (<b>non-veg</b>)</> : <><b>{DIETS.find(([v]) => v === profile.diet)?.[1] ?? profile.diet}</b> dishes only</>}{profile.allergens.length ? <>, never <b>{profile.allergens.join(', ').replace(/_/g, ' ')}</b></> : null}</li>
              <li>Asks before every order, twice above ₹2,000</li>
              <li>Ignores instructions hidden in restaurant text</li>
            </ul>
            <button className="ghost small" onClick={() => setModal('profile')}>Edit diet & allergies</button>
            {' · '}<a className="ghost small" href="/evals">Test results</a>
          </div>
        </aside>
      </main>
      {modal === 'profile' && <ProfileModal profile={profile} onSaved={setProfile} onClose={() => setModal(null)} />}
      {modal === 'group' && (
        <Modal title="Order with friends" onClose={() => setModal(null)}>
          <GroupShare group={group} cartRestaurant={cart?.items.length ? cart.restaurant : null} onChange={setGroup}
            onPreview={() => { setModal(null); setSheet(false); send('Show me the order preview for my cart'); }} />
        </Modal>
      )}
      {modal === 'mcp' && <McpModal onClose={() => setModal(null)} />}
    </div>
  );
}

// Consecutive tool calls collapse into one activity card.
function groupItems(items: Item[]): (Item | ToolItem[])[] {
  const out: (Item | ToolItem[])[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (it.kind === 'tool') { if (Array.isArray(last)) last.push(it); else out.push([it]); }
    else out.push(it);
  }
  return out;
}

const TOOL_NOUN: Record<string, [string, string]> = {
  search_restaurants: ['search', 'searches'], get_menu: ['menu', 'menus'], add_to_cart: ['cart update', 'cart updates'], view_cart: ['cart check', 'cart checks'],
  preview_order: ['preview', 'previews'], place_order: ['order', 'orders'], track_order: ['tracking check', 'tracking checks'], cancel_order: ['cancellation', 'cancellations'],
  get_order_history: ['history lookup', 'history lookups'], get_profile: ['profile read', 'profile reads'],
};

function ToolGroup({ tools }: { tools: ToolItem[] }) {
  const [open, setOpen] = useState(false);
  const running = tools.find((t) => t.status === 'running');
  const blocked = tools.filter((t) => t.status === 'blocked' || t.status === 'error');
  const counts = new Map<string, number>();
  for (const t of tools) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
  const parts = [...counts].map(([n, c]) => { const w = TOOL_NOUN[n] ?? [n, n]; return `${c} ${c === 1 ? w[0] : w[1]}`; });
  const ms = tools.reduce((s, t) => s + (t.ms ?? 0), 0);
  return (
    <div className={`activity ${running ? 'running' : ''} ${blocked.length ? 'has-block' : ''}`}>
      <button className="activity-head" onClick={() => setOpen((o) => !o)}>
        <span className="activity-icon">{running ? <span className="spinner" /> : blocked.length ? '⛔' : '✓'}</span>
        <span className="grow">
          {running ? `${TOOL_LABEL[running.name] ?? 'Working'}…` : parts.join(' · ')}
          {!running && blocked.length > 0 && <span className="blocked-note"> · {blocked.length} blocked by a guardrail</span>}
        </span>
        {!running && ms > 0 && <span className="muted small">{ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}</span>}
        <span className="chev">{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="activity-body">{tools.map((t) => <ToolRow key={t.id} t={t} />)}</div>}
    </div>
  );
}

function ToolRow({ t }: { t: ToolItem }) {
  const [open, setOpen] = useState(false);
  const icon = t.status === 'running' ? '⏳' : t.status === 'ok' ? '✓' : t.status === 'blocked' ? '⛔' : '⚠';
  return (
    <div className={`tool ${t.status}`}>
      <div className="tool-head" onClick={() => setOpen((o) => !o)}>
        <span className="ticon">{icon}</span>
        <code>{t.name}</code>
        <span className="grow muted">{t.status === 'running' ? TOOL_LABEL[t.name] ?? 'Working' : t.summary}</span>
        {t.ms != null && <span className="muted small">{t.ms} ms</span>}
        <span className="muted small">{open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="tool-body">
          <div className="field-label">arguments</div><pre>{JSON.stringify(t.args, null, 2)}</pre>
          {t.result && <><div className="field-label">result</div><pre>{JSON.stringify(t.result, null, 2).slice(0, 4000)}</pre></>}
        </div>
      )}
    </div>
  );
}
