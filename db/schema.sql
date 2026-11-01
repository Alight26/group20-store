-- Group 20 Store database tables. Run every time the app starts; IF NOT EXISTS makes that safe.
-- carts and cart_items are added by UI-1 (Shopping Cart).

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  first_name    TEXT    NOT NULL,
  last_name     TEXT    NOT NULL,
  email         TEXT    NOT NULL UNIQUE,          -- always saved trimmed + lowercase
  password_hash TEXT    NOT NULL,                 -- bcrypt hash, never the password itself
  role          TEXT    NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'manager')),
  wants_deals   INTEGER NOT NULL DEFAULT 0,       -- 1 = "Email me about deals" was ticked
  created_at    TEXT    DEFAULT CURRENT_TIMESTAMP
);

-- One row per colour + size (a shirt in 2 colours is 2 rows).
CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  description TEXT,
  category    TEXT    NOT NULL CHECK (category IN
                ('Electronics', 'Clothing', 'Home & Kitchen', 'Sports', 'Books', 'Toys', 'Beauty')),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),   -- 7999 means $79.99
  colour      TEXT,
  size        TEXT,                                        -- empty for products without sizes
  stock       INTEGER NOT NULL CHECK (stock >= 0)
);
