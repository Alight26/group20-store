-- Group 20 Store database tables. Run every time the app starts; IF NOT EXISTS makes that safe.
-- New tables can be added at the end: existing databases get them the next time the app starts.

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

-- UI-1 Shopping Cart. Only logged-in customers have a cart here; a guest's cart is kept in the
-- session until they log in or sign up, then it is merged into this one.
CREATE TABLE IF NOT EXISTS carts (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,   -- one cart per user
  created_at TEXT    DEFAULT CURRENT_TIMESTAMP
);

-- One row per product in a cart. No price is saved: the cart always shows the current price.
CREATE TABLE IF NOT EXISTS cart_items (
  id         INTEGER PRIMARY KEY,
  cart_id    INTEGER NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  UNIQUE (cart_id, product_id)                     -- adding the same product again raises the quantity
);

-- REP-3 Product Reviews. A review belongs to one product row, but the product page shows the
-- reviews of every colour/size of that product (same name), so a customer writes one per product name.
CREATE TABLE IF NOT EXISTS reviews (
  id         INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body       TEXT    NOT NULL,
  created_at TEXT    DEFAULT CURRENT_TIMESTAMP
);
