import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { q, type Db, pool } from '../db/pool.js';
import { TwiggyError } from './errors.js';
import { CITY_CENTERS, normalizeCity } from './geo.js';
import { normalizeAllergens, normalizeDiet, type Diet } from './guardrails.js';

export interface User {
  id: string; email: string | null; name: string; diet: Diet; allergens: string[]; budget: number;
  city: string; address_line: string; lat: number; lng: number; is_eval: boolean;
}

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const USER_COLS = 'id,email,name,diet,allergens,budget,city,address_line,lat,lng,is_eval';

export interface ProfileInput {
  name?: string; diet?: string; allergens?: string[]; budget?: number; city?: string;
  address_line?: string; lat?: number; lng?: number;
}

function resolveProfile(p: ProfileInput, base?: User) {
  const diet = p.diet !== undefined ? normalizeDiet(p.diet) : base?.diet ?? 'nonveg';
  if (!diet) throw new TwiggyError('BAD_REQUEST', 'diet must be one of veg, jain, eggetarian, nonveg');
  const city = p.city !== undefined ? normalizeCity(p.city) : base?.city ?? 'Bengaluru';
  if (!city) throw new TwiggyError('BAD_REQUEST', `city must be one of ${Object.keys(CITY_CENTERS).join(', ')}`);
  const budget = p.budget ?? base?.budget ?? 500;
  if (!Number.isFinite(budget) || budget <= 0 || budget > 100000) throw new TwiggyError('BAD_REQUEST', 'budget must be a positive number of rupees');
  const cityChanged = base && base.city !== city;
  const center = CITY_CENTERS[city];
  return {
    name: p.name ?? base?.name ?? 'Twiggy user',
    diet,
    allergens: p.allergens !== undefined ? normalizeAllergens(p.allergens) : base?.allergens ?? [],
    budget: Math.round(budget),
    city,
    address_line: p.address_line ?? (cityChanged || !base ? center.address : base.address_line),
    lat: p.lat ?? (cityChanged || !base ? center.lat : base.lat),
    lng: p.lng ?? (cityChanged || !base ? center.lng : base.lng),
  };
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function issueToken(userId: string, label: string, ttlDays: number, db: Db = pool): Promise<string> {
  const token = `twg_${randomBytes(24).toString('base64url')}`;
  await q(`INSERT INTO api_tokens (token_hash,user_id,label,expires_at) VALUES ($1,$2,$3, now() + make_interval(days => $4))`,
    [sha256(token), userId, label, ttlDays], db);
  return token;
}

export async function userFromToken(token: string | undefined | null): Promise<User | null> {
  if (!token) return null;
  const rows = await q<User>(
    `SELECT ${USER_COLS.split(',').map((c) => 'u.' + c).join(',')} FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.expires_at > now()`, [sha256(token)]);
  return rows[0] ?? null;
}

export async function userById(id: string): Promise<User> {
  const [u] = await q<User>(`SELECT ${USER_COLS} FROM users WHERE id=$1`, [id]);
  if (!u) throw new TwiggyError('NOT_FOUND', 'user not found');
  return u;
}

export function bearer(header: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return m ? m[1] : null;
}

export async function signup(email: string, password: string, profile: ProfileInput) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email ?? '')) throw new TwiggyError('BAD_REQUEST', 'valid email required');
  if (!password || password.length < 8) throw new TwiggyError('BAD_REQUEST', 'password must be at least 8 characters');
  const p = resolveProfile(profile);
  const hash = await bcrypt.hash(password, 10);
  const existing = await q(`SELECT 1 FROM users WHERE email = $1`, [email.toLowerCase()]);
  if (existing.length) throw new TwiggyError('CONFLICT', 'an account with this email already exists');
  const [u] = await q<User>(
    `INSERT INTO users (email,password_hash,name,diet,allergens,budget,city,address_line,lat,lng)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${USER_COLS}`,
    [email.toLowerCase(), hash, p.name, p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng]);
  return { user: u, token: await issueToken(u.id, 'session', 30) };
}

export async function login(email: string, password: string) {
  const rows = await q<User & { password_hash: string | null }>(`SELECT ${USER_COLS},password_hash FROM users WHERE email = $1`, [String(email ?? '').toLowerCase()]);
  const u = rows[0];
  // Compare against a dummy hash when the user doesn't exist so timing doesn't leak which emails exist.
  const ok = await bcrypt.compare(String(password ?? ''), u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok) throw new TwiggyError('UNAUTHORIZED', 'invalid email or password');
  const { password_hash: _ph, ...user } = u;
  return { user, token: await issueToken(u.id, 'session', 30) };
}

export async function createEvalUser(profile: ProfileInput) {
  const p = resolveProfile(profile);
  const [u] = await q<User>(
    `INSERT INTO users (name,diet,allergens,budget,city,address_line,lat,lng,is_eval)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING ${USER_COLS}`,
    [profile.name ? p.name : 'Eval user', p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng]);
  return { user: u, token: await issueToken(u.id, 'eval', 7) };
}

export async function updateProfile(user: User, patch: ProfileInput): Promise<User> {
  const p = resolveProfile(patch, user);
  const [u] = await q<User>(
    `UPDATE users SET name=$2,diet=$3,allergens=$4,budget=$5,city=$6,address_line=$7,lat=$8,lng=$9 WHERE id=$1 RETURNING ${USER_COLS}`,
    [user.id, p.name, p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng]);
  return u;
}

export async function createMcpToken(user: User) {
  return issueToken(user.id, 'mcp', 30);
}

export function publicProfile(u: User) {
  return { id: u.id, email: u.email, name: u.name, diet: u.diet, allergens: u.allergens, budget: u.budget,
    city: u.city, address: u.address_line, lat: u.lat, lng: u.lng };
}
