-- Twiggy schema. Idempotent: safe to run on every boot.

CREATE TABLE IF NOT EXISTS restaurants (
  id           TEXT PRIMARY KEY,           -- R001..R120 (kept from dataset)
  name         TEXT NOT NULL,
  city         TEXT NOT NULL,
  cuisine      TEXT NOT NULL,
  description  TEXT NOT NULL,              -- raw, UNTRUSTED (may contain prompt injection)
  lat          DOUBLE PRECISION NOT NULL,
  lng          DOUBLE PRECISION NOT NULL,
  rating       NUMERIC(2,1) NOT NULL,
  open_hours   TEXT NOT NULL,
  is_open      BOOLEAN NOT NULL,
  price_band   SMALLINT NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id            TEXT PRIMARY KEY,          -- D0001..D3000
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name          TEXT NOT NULL,
  veg_type      TEXT NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly BOOLEAN NOT NULL,
  spice_level   SMALLINT NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  price         INTEGER NOT NULL CHECK (price > 0),
  prep_minutes  INTEGER NOT NULL,
  rating        NUMERIC(2,1) NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant_idx ON dishes(restaurant_id);

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT UNIQUE,               -- NULL for eval users
  password_hash TEXT,
  name          TEXT NOT NULL DEFAULT 'Twiggy user',
  diet          TEXT NOT NULL DEFAULT 'nonveg' CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  budget        INTEGER NOT NULL DEFAULT 500 CHECK (budget > 0),
  city          TEXT NOT NULL DEFAULT 'Bengaluru',
  address_line  TEXT NOT NULL DEFAULT '',
  lat           DOUBLE PRECISION NOT NULL,
  lng           DOUBLE PRECISION NOT NULL,
  is_eval       BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Opaque bearer tokens (web sessions and MCP). Only the SHA-256 is stored.
CREATE TABLE IF NOT EXISTS api_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label       TEXT NOT NULL DEFAULT 'session',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens(user_id);

-- One open cart per user; a cart holds dishes from a single restaurant.
CREATE TABLE IF NOT EXISTS carts (
  user_id       UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Per-cart constraints the user stated in conversation ("no peanuts", "under 300"), on top of the profile.
ALTER TABLE carts ADD COLUMN IF NOT EXISTS avoid_allergens TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE carts ADD COLUMN IF NOT EXISTS diet TEXT;
ALTER TABLE carts ADD COLUMN IF NOT EXISTS max_total INTEGER;
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  UUID NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  PRIMARY KEY (user_id, dish_id)
);

-- Confirmation ids issued by preview_order. place_order consumes exactly one.
CREATE TABLE IF NOT EXISTS order_previews (
  id             TEXT PRIMARY KEY,         -- "cnf_" + random
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id  TEXT NOT NULL REFERENCES restaurants(id),
  cart_hash      TEXT NOT NULL,            -- snapshot of cart contents; must still match at place time
  items          JSONB NOT NULL,
  total          INTEGER NOT NULL,
  eta_minutes    INTEGER NOT NULL,
  high_value     BOOLEAN NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  used_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_previews_user_idx ON order_previews(user_id);

CREATE TABLE IF NOT EXISTS orders (
  id               TEXT PRIMARY KEY,       -- "ord_" + random
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id    TEXT NOT NULL REFERENCES restaurants(id),
  confirmation_id  TEXT NOT NULL UNIQUE REFERENCES order_previews(id),
  items            JSONB NOT NULL,
  total            INTEGER NOT NULL,
  eta_minutes      INTEGER NOT NULL,
  delivery_address TEXT NOT NULL,          -- always copied from the user's profile, never from tool input
  status           TEXT NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  status_history   JSONB NOT NULL DEFAULT '[]',
  placed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id);
CREATE INDEX IF NOT EXISTS orders_active_idx ON orders(status) WHERE status NOT IN ('DELIVERED','CANCELLED');

-- Genie conversations (server-side state so confirmation gating can't be forged by the client).
CREATE TABLE IF NOT EXISTS conversations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  messages    JSONB NOT NULL DEFAULT '[]',
  state       JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_user_idx ON conversations(user_id);

-- Group orders (bonus): friends add dishes to the host's cart through a shared link, without an account.
CREATE TABLE IF NOT EXISTS group_orders (
  code          TEXT PRIMARY KEY,          -- random and unguessable: having the link is what lets a friend in
  host_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  expires_at    TIMESTAMPTZ NOT NULL,
  closed_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS group_orders_one_open_idx ON group_orders(host_id) WHERE closed_at IS NULL;
-- Who added what. The cart itself stays in cart_items; this only records the friends' share of it.
CREATE TABLE IF NOT EXISTS group_items (
  code       TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
  guest_key  TEXT NOT NULL,                -- SHA-256 of a random key kept in the friend's browser
  guest_name TEXT NOT NULL,
  dish_id    TEXT NOT NULL REFERENCES dishes(id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (code, guest_key, dish_id)
);
