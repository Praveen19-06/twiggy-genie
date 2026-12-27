import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

// Group orders. Host side: GroupModal (start, share, stop). Friends' side: GroupPage at /group/<code>, no login.
type Friend = { name: string; items: { name: string; quantity: number }[] };
export type Group = { code: string; restaurant: { id: string; name: string }; expires_at: string; friends: Friend[] };
type Dish = { id: string; name: string; price: number; veg_type: string; spice_level: number; allergens: string[]; rating: number };
type View = {
  host_name: string; restaurant: { name: string; cuisine: string };
  cart: { total: number; items: { dish_id: string; name: string; quantity: number }[] };
  friends: Friend[]; mine: { dish_id: string; quantity: number }[]; dishes: Dish[];
};
const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];
const words = (s: string) => s.replace(/_/g, ' ');

export function FriendList({ friends }: { friends: Friend[] }) {
  return <>{friends.map((f, i) => <div className="small friend" key={i}><b>{f.name}</b> {f.items.map((x) => `${x.quantity} × ${x.name}`).join(', ')}</div>)}</>;
}

export function GroupShare({ group, cartRestaurant, onChange, onPreview }: { group: Group | null; cartRestaurant: { id: string; name: string } | null; onChange: (g: Group | null) => void; onPreview: () => void }) {
  const [restaurants, setRestaurants] = useState<{ id: string; name: string; cuisine: string; rating: number }[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const needPick = !group && !cartRestaurant;
  useEffect(() => {
    if (!needPick) return;
    api('GET', '/api/restaurants?limit=20&sort_by=rating').then((r) => { setRestaurants(r.restaurants); setPick((p) => p || r.restaurants[0]?.id || ''); }).catch((e) => setErr(e.message));
  }, [needPick]);
  const run = async (method: string, body?: unknown) => {
    setErr(''); setBusy(true);
    try { onChange((await api<{ group: Group | null }>(method, '/api/group', body)).group); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  if (!group) return (
    <>
      <p className="muted">Friends open your link, type their name and add dishes to your cart. They don't need an account. Only you can place the order.</p>
      {cartRestaurant ? <p>Your friends will choose from <b>{cartRestaurant.name}</b>, the restaurant in your cart.</p> : (
        <label>Restaurant<select value={pick} onChange={(e) => setPick(e.target.value)}>{restaurants.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.cuisine} · ★ {r.rating}</option>)}</select></label>
      )}
      {err && <div className="error">{err}</div>}
      <button className="primary" disabled={busy || (needPick && !pick)} onClick={() => run('POST', { restaurant_id: pick || undefined })}>Create group link</button>
    </>
  );
  const url = `${location.origin}/group/${group.code}`;
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setErr('Could not copy. Select the link and copy it yourself.'); } };
  return (
    <>
      <p className="muted">Share this link. Friends pick from <b>{group.restaurant.name}</b> and see only dishes that fit your diet and allergies. It stops working when you order, or at {new Date(group.expires_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.</p>
      <code className="block">{url}</code>
      <div className="group-actions">
        <button className="primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        <a className="secondary" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Add your food to our Twiggy order: ${url}`)}`}>Share on WhatsApp</a>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="field-label">Added by friends</div>
      {group.friends.length ? <FriendList friends={group.friends} /> : <p className="muted small">Nobody has added a dish yet. This list updates by itself.</p>}
      <div className="group-actions">
        {group.friends.length > 0 && <button className="primary" onClick={onPreview}>Everyone's done, show preview</button>}
        <button className="ghost" disabled={busy} onClick={() => run('DELETE')}>Stop sharing</button>
      </div>
    </>
  );
}

const saved = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode: works until the tab closes */ } };
function browserKey() {
  const k = saved('twiggy_guest_key') || crypto.randomUUID();
  save('twiggy_guest_key', k);
  return k;
}

export default function GroupPage({ code }: { code: string }) {
  const [key] = useState(browserKey);
  const [name, setName] = useState(() => saved('twiggy_guest_name'));
  const [avoid, setAvoid] = useState<string[]>([]);
  const [veg, setVeg] = useState(false);
  const [find, setFind] = useState('');
  const [view, setView] = useState<View | null>(null);
  const [ended, setEnded] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const me = { guest_key: key, name, diet: veg ? 'veg' : undefined, avoid_allergens: avoid };
  const meKey = JSON.stringify([veg, avoid]);

  const load = useCallback(() => api<View>('POST', `/api/group/${code}/view`, { guest_key: key, diet: veg ? 'veg' : undefined, avoid_allergens: avoid })
    .then((v) => { setView(v); setEnded(''); }).catch((e) => { if (/has ended/.test(e.message)) setEnded(e.message); else setErr(e.message); }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [code, key, meKey]);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 5000); return () => clearInterval(t); }, [load]);

  const act = async (what: 'add' | 'remove', dish_id: string) => {
    if (!name.trim()) { setErr('Type your name first, so your friend knows who added what.'); document.getElementById('guest-name')?.focus(); return; }
    setErr(''); setBusy(true); save('twiggy_guest_name', name.trim());
    try { setView(await api<View>('POST', `/api/group/${code}/${what}`, { ...me, dish_id })); } catch (e: any) { setErr(e.message); load(); } finally { setBusy(false); }
  };

  if (ended) return <div className="auth"><div className="auth-card"><h2>This group order has ended</h2><p className="muted">It was ordered, stopped or timed out. Ask your friend for a new link.</p><a href="/">Order your own food with Genie</a></div></div>;
  if (!view) return <div className="auth"><p className="muted">{err || 'Loading the menu…'}</p></div>;
  const count = (id: string) => view.mine.find((m) => m.dish_id === id)?.quantity ?? 0;
  const dishes = view.dishes.filter((d) => d.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="evals group-page">
      <header className="evals-head"><span className="brand"><span className="lamp">✦</span> Genie <small>by Twiggy</small></span></header>
      <h1>Add your food to {view.host_name}'s order</h1>
      <p className="muted">From <b>{view.restaurant.name}</b> ({view.restaurant.cuisine}). {view.host_name} checks everything and places the order. The menu shows only dishes that suit this group.</p>
      <div className="group-me">
        <label>Your name<input id="guest-name" value={name} maxLength={30} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></label>
        <label>Find a dish<input value={find} onChange={(e) => setFind(e.target.value)} /></label>
      </div>
      <div className="field-label">Hide dishes with</div>
      <div className="chips">
        <button className={veg ? 'chip on' : 'chip'} aria-pressed={veg} onClick={() => setVeg(!veg)}>egg or meat</button>
        {ALLERGENS.map((a) => <button key={a} className={avoid.includes(a) ? 'chip on' : 'chip'} aria-pressed={avoid.includes(a)} onClick={() => setAvoid((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a]))}>{words(a)}</button>)}
      </div>
      {err && <div className="error" role="alert">{err}</div>}
      <div className="eval-list">
        {dishes.map((d) => (
          <div className="group-dish" key={d.id}>
            <span className={`dot ${d.veg_type}`} title={d.veg_type} />
            <span className="grow">{d.name}<small>★ {d.rating}{d.spice_level ? ` · spice ${d.spice_level}/5` : ''}{d.allergens.length ? ` · contains ${d.allergens.map(words).join(', ')}` : ''}</small></span>
            <span>₹{d.price}</span>
            {count(d.id) > 0 ? (
              <span className="qty"><button aria-label={`Remove one ${d.name}`} disabled={busy} onClick={() => act('remove', d.id)}>−</button><b>{count(d.id)}</b><button aria-label={`Add one more ${d.name}`} disabled={busy} onClick={() => act('add', d.id)}>+</button></span>
            ) : <button className="secondary" aria-label={`Add ${d.name}`} disabled={busy} onClick={() => act('add', d.id)}>Add</button>}
          </div>
        ))}
        {!dishes.length && <p className="muted group-none">No dishes match. Try another name, or untick a filter.</p>}
      </div>
      <div className="panel group-cart">
        <h4>Whole order <span className="muted small">· ₹{view.cart.total}</span></h4>
        {view.cart.items.length ? view.cart.items.map((i) => <div className="line" key={i.dish_id}>{i.quantity} × {i.name}</div>) : <p className="muted small">Nothing added yet.</p>}
        <FriendList friends={view.friends} />
      </div>
    </div>
  );
}
