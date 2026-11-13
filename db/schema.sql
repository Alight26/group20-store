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

-- UI-2 Checkout. One row per order. user_id is empty for a guest order; if an account is deleted
-- its orders stay (for the sales report) and lose the link. The card is never stored: only its
-- brand and last 4 digits. Money is in whole cents, like products.price_cents.
CREATE TABLE IF NOT EXISTS orders (
  id              INTEGER PRIMARY KEY,                 -- shown as "G20-<id>"
  user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email           TEXT    NOT NULL,
  full_name       TEXT    NOT NULL,
  street          TEXT    NOT NULL,
  city            TEXT    NOT NULL,
  province        TEXT    NOT NULL,                    -- 2-letter code, e.g. 'ON'
  postal_code     TEXT    NOT NULL,                    -- 'A1A 1A1'
  phone           TEXT    NOT NULL,                    -- 10 digits
  shipping_method TEXT    NOT NULL CHECK (shipping_method IN ('standard', 'express')),
  subtotal_cents  INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  shipping_cents  INTEGER NOT NULL CHECK (shipping_cents >= 0),
  tax_cents       INTEGER NOT NULL CHECK (tax_cents >= 0),
  total_cents     INTEGER NOT NULL CHECK (total_cents >= 0),
  card_brand      TEXT    NOT NULL,                    -- 'Visa', 'Mastercard', 'Amex' or 'Card'
  card_last4      TEXT    NOT NULL CHECK (length(card_last4) = 4),
  -- UI-2 only writes 'Placed'; Order Tracking (REP-1) moves an order through the others.
  status          TEXT    NOT NULL DEFAULT 'Placed'
                    CHECK (status IN ('Placed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered')),
  created_at      TEXT    DEFAULT CURRENT_TIMESTAMP
);

-- One row per product in an order. The label and price are copied at the moment of the order,
-- so the order still shows what was paid if the product's name or price changes later.
CREATE TABLE IF NOT EXISTS order_items (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  product_label TEXT    NOT NULL,                      -- "Cotton T-Shirt (Blue, M)"
  price_cents   INTEGER NOT NULL CHECK (price_cents >= 0),
  quantity      INTEGER NOT NULL CHECK (quantity > 0)
);

-- REP-1 Order Tracking: when an order reached each status, for the S6 timeline.
-- "Placed" is not stored here; it is the order's own created_at.
CREATE TABLE IF NOT EXISTS order_status_history (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT    NOT NULL
               CHECK (status IN ('Processing', 'Shipped', 'Out for Delivery', 'Delivered')),
  changed_at TEXT    DEFAULT CURRENT_TIMESTAMP
);

-- UI-5 Wishlist. Only logged-in customers have a wishlist. One row per saved product.
CREATE TABLE IF NOT EXISTS wishlist_items (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  added_at   TEXT    DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, product_id)                     -- saving the same product twice keeps one row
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
