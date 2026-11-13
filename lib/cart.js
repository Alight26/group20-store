// UI-1 Shopping Cart: everything the cart does, in one place.
//
// Routes never need to know who is shopping:
//   - a guest's cart is a list in the session:   req.session.cart = [{ productId, quantity }]
//   - a logged-in user's cart is in the database: carts (one per user) + cart_items
// When a guest logs in or signs up, mergeGuestCart() moves the session cart into the database.
//
// Stock rules (the same everywhere):
//   - a product with stock 0 cannot be added
//   - a quantity is never more than the stock: asking for more gives the stock, with "Only N left"
//   - if the stock drops after adding, the cart page lowers the quantity to the stock;
//     a line whose stock is 0 stays visible as "Out of stock" and is not counted in the subtotal
//
// addItem / updateItem / removeItem return a message for the next page, { type, text }, or null.
const db = require('../db');

const NOT_FOUND = 'Sorry, we could not find that product.';
const BAD_QUANTITY = 'Please choose a quantity of 1 or more.';
const NOT_IN_CART = 'That item is not in your cart.';

const success = (text) => ({ type: 'success', text });
const warning = (text) => ({ type: 'warning', text });
const error = (text) => ({ type: 'danger', text });

// The name a customer sees for one product: "Cotton T-Shirt (Blue, M)". The seed has several
// colours and sizes of the same product, so the name alone does not say which one is meant.
// Used in every cart message, on the cart page and on the Add to cart button (app.locals).
function productLabel(product) {
  const details = [product.colour, product.size].filter(Boolean).join(', ');
  return details ? `${product.name} (${details})` : product.name;
}

const outOfStock = (product) => error(`Sorry, ${productLabel(product)} is out of stock.`);
const onlyLeft = (product) =>
  warning(`Only ${product.stock} left of ${productLabel(product)}, so your cart has ${product.stock}.`);

// Form values arrive as text. Returns a whole number of 1 or more, or null for anything else
// ("0", "-3", "1.5", "abc", a huge number, a missing field).
function toPositiveInteger(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function findProduct(productId) {
  return db.prepare('SELECT id, name, colour, size, price_cents, stock FROM products WHERE id = ?').get(productId);
}

// The product for a productId typed into a form, or undefined if it is not a real product.
function findProductFromForm(rawProductId) {
  const productId = toPositiveInteger(rawProductId);
  return productId ? findProduct(productId) : undefined;
}

// ---------- Where the cart is stored (session for guests, database for users) ----------

function userCartItems(userId) {
  return db
    .prepare(
      `SELECT ci.product_id AS productId, ci.quantity
       FROM cart_items ci JOIN carts c ON c.id = ci.cart_id
       WHERE c.user_id = ? ORDER BY ci.id`,
    )
    .all(userId);
}

function saveUserQuantity(userId, productId, quantity) {
  // Make the user's cart the first time they add something (carts.user_id is UNIQUE).
  db.prepare('INSERT OR IGNORE INTO carts (user_id) VALUES (?)').run(userId);
  const cart = db.prepare('SELECT id FROM carts WHERE user_id = ?').get(userId);
  db.prepare(
    `INSERT INTO cart_items (cart_id, product_id, quantity) VALUES (?, ?, ?)
     ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = excluded.quantity`,
  ).run(cart.id, productId, quantity);
}

function readItems(req) {
  if (req.user) return userCartItems(req.user.id);
  return [...(req.session.cart || [])];
}

function quantityInCart(req, productId) {
  const item = readItems(req).find((line) => line.productId === productId);
  return item ? item.quantity : 0;
}

function saveQuantity(req, productId, quantity) {
  if (req.user) return saveUserQuantity(req.user.id, productId, quantity);
  const cart = req.session.cart || [];
  const item = cart.find((line) => line.productId === productId);
  if (item) item.quantity = quantity;
  else cart.push({ productId, quantity });
  req.session.cart = cart;
}

function deleteItem(req, productId) {
  if (req.user) {
    db.prepare(
      'DELETE FROM cart_items WHERE product_id = ? AND cart_id = (SELECT id FROM carts WHERE user_id = ?)',
    ).run(productId, req.user.id);
    return;
  }
  req.session.cart = (req.session.cart || []).filter((line) => line.productId !== productId);
}

// ---------- What the routes call ----------

// Number of lines in the cart (not units), for the header's "Cart (N)".
function countLines(req) {
  if (req.user) {
    return db
      .prepare(
        `SELECT COUNT(*) AS n FROM cart_items
         WHERE cart_id = (SELECT id FROM carts WHERE user_id = ?)`,
      )
      .get(req.user.id).n;
  }
  return (req.session.cart || []).length;
}

// "Add to cart": quantity is optional and defaults to 1.
function addItem(req, rawProductId, rawQuantity) {
  const product = findProductFromForm(rawProductId);
  if (!product) return error(NOT_FOUND);
  const quantity = rawQuantity === undefined || rawQuantity === '' ? 1 : toPositiveInteger(rawQuantity);
  if (!quantity) return error(BAD_QUANTITY);
  if (product.stock === 0) return outOfStock(product);

  const wanted = quantityInCart(req, product.id) + quantity;
  if (wanted > product.stock) {
    saveQuantity(req, product.id, product.stock);
    return onlyLeft(product);
  }
  saveQuantity(req, product.id, wanted);
  return success(`Added ${productLabel(product)} to your cart`);
}

// The cart page's - / + buttons (action 'minus' or 'plus'), or a typed quantity.
function updateItem(req, rawProductId, { action, quantity } = {}) {
  const product = findProductFromForm(rawProductId);
  if (!product) return error(NOT_FOUND);
  const current = quantityInCart(req, product.id);
  if (!current) return error(NOT_IN_CART);

  let wanted;
  if (action === 'plus') wanted = current + 1;
  else if (action === 'minus') wanted = current - 1;
  else wanted = toPositiveInteger(quantity);

  // The - button is disabled at 1; Remove is how an item leaves the cart.
  if (action === 'minus' && wanted < 1) return warning(`To take ${productLabel(product)} out of your cart, use Remove.`);
  if (!wanted) return error(BAD_QUANTITY);
  if (product.stock === 0) return outOfStock(product);
  if (wanted > product.stock) {
    saveQuantity(req, product.id, product.stock);
    return onlyLeft(product);
  }
  saveQuantity(req, product.id, wanted);
  return null; // the new quantity on the page is the confirmation
}

function removeItem(req, rawProductId) {
  const product = findProductFromForm(rawProductId);
  if (!product) return error(NOT_FOUND);
  if (!quantityInCart(req, product.id)) return error(NOT_IN_CART);
  deleteItem(req, product.id);
  return success(`Removed ${productLabel(product)} from your cart.`);
}

// Everything the cart page (S4) shows. Applies the stock rules first, so the page is never out of date:
// a quantity above the stock is lowered and saved, with a message.
function getCartView(req) {
  const lines = [];
  const messages = [];
  for (const item of readItems(req)) {
    const product = findProduct(item.productId);
    if (!product) {
      deleteItem(req, item.productId);
      continue;
    }
    let quantity = item.quantity;
    if (product.stock > 0 && quantity > product.stock) {
      quantity = product.stock;
      saveQuantity(req, product.id, quantity);
      messages.push(onlyLeft(product));
    }
    lines.push({
      productId: product.id,
      name: product.name,
      label: productLabel(product),
      colour: product.colour,
      size: product.size,
      priceCents: product.price_cents,
      stock: product.stock,
      quantity,
      lineSubtotalCents: product.price_cents * quantity,
      outOfStock: product.stock === 0,
    });
  }
  const subtotalCents = lines
    .filter((line) => !line.outOfStock)
    .reduce((sum, line) => sum + line.lineSubtotalCents, 0);
  return { lines, subtotalCents, messages };
}

// UI-2: after an order is placed, the cart is emptied (the saved cart for a user, the session
// cart for a guest). placeOrder calls it inside its transaction, so a failed order keeps the cart.
function clearCart(req) {
  if (req.user) {
    db.prepare('DELETE FROM cart_items WHERE cart_id = (SELECT id FROM carts WHERE user_id = ?)').run(req.user.id);
    return;
  }
  req.session.cart = [];
}

// On log in and sign-up: add the guest's session cart to the user's saved cart, then clear it.
// Same product in both -> quantities added, capped at stock. A product that has sold out is still
// moved (with a message), so the cart page shows it marked "Out of stock", as for any saved line.
// Returns the messages to show (empty when nothing had to change).
function mergeGuestCart(req, userId) {
  // One transaction: either every guest item is saved, or none is. If anything fails half-way,
  // the guest cart is kept, so a second try does not add the first items twice.
  db.exec('BEGIN');
  let messages;
  try {
    messages = mergeItems(req.session.cart || [], userId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  delete req.session.cart;
  return messages;
}

function mergeItems(guestItems, userId) {
  const messages = [];
  for (const item of guestItems) {
    const product = findProduct(item.productId);
    if (!product) continue;
    const saved = userCartItems(userId).find((line) => line.productId === product.id);
    if (product.stock === 0) {
      if (!saved) saveUserQuantity(userId, product.id, item.quantity);
      messages.push(outOfStock(product));
      continue;
    }
    const wanted = (saved ? saved.quantity : 0) + item.quantity;
    if (wanted > product.stock) {
      saveUserQuantity(userId, product.id, product.stock);
      messages.push(onlyLeft(product));
    } else {
      saveUserQuantity(userId, product.id, wanted);
    }
  }
  return messages;
}

module.exports = { productLabel, addItem, updateItem, removeItem, getCartView, countLines, mergeGuestCart, clearCart, toPositiveInteger };
