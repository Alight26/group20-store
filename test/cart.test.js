// Integration tests for UI-1 Shopping Cart: add to cart, the S4 cart page, stock rules,
// the guest cart (session), the saved cart (database) and the guest-cart merge on log in / sign-up.
// They run the real Express app on a free port against an in-memory SQLite database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createClient, validForm, db } = require('./helpers/server');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

// Each test makes its own products, so changing stock in one test never affects another.
let productNumber = 0;
function makeProduct({ name, priceCents = 1000, stock = 10, colour = 'Black', size = null } = {}) {
  productNumber += 1;
  const result = db
    .prepare(
      `INSERT INTO products (name, category, price_cents, colour, size, stock)
       VALUES (?, 'Electronics', ?, ?, ?, ?)`,
    )
    .run(name || `Test Product ${productNumber}`, priceCents, colour, size, stock);
  return Number(result.lastInsertRowid);
}
function setStock(productId, stock) {
  db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(stock, productId);
}

let emailNumber = 0;
function newEmail() {
  emailNumber += 1;
  return `cart${emailNumber}@example.com`;
}
async function signUp(client, email) {
  const res = await client.request('/register', { method: 'POST', form: validForm({ email }) });
  assert.equal(res.status, 302, 'sign-up worked');
}
async function logIn(client, email) {
  const res = await client.request('/login', { method: 'POST', form: { email, password: 'Secret#123' } });
  assert.equal(res.status, 302, 'log-in worked');
}
async function logOut(client) {
  await client.request('/logout', { method: 'POST' });
}

function addToCart(client, productId, quantity, headers) {
  const form = { productId: String(productId) };
  if (quantity !== undefined) form.quantity = String(quantity);
  return client.request('/cart/add', { method: 'POST', form, headers });
}
function updateCart(client, productId, form) {
  return client.request('/cart/update', { method: 'POST', form: { productId: String(productId), ...form } });
}
function removeFromCart(client, productId) {
  return client.request('/cart/remove', { method: 'POST', form: { productId: String(productId) } });
}

// The number in the header's "Cart (N)".
function headerCount(html) {
  const match = html.match(/Cart \(<span class="cart-count">(\d+)<\/span>\)/);
  assert.ok(match, 'header shows Cart (N)');
  return Number(match[1]);
}
// The cart page's rows, keyed by product id: { quantity, lineSubtotal, outOfStock }.
function cartRows(html) {
  const rows = {};
  for (const match of html.matchAll(/<tr class="cart-line[^"]*" data-product-id="(\d+)">([\s\S]*?)<\/tr>/g)) {
    const body = match[2];
    rows[match[1]] = {
      quantity: Number(body.match(/<span class="cart-quantity"[^>]*>(\d+)<\/span>/)[1]),
      lineSubtotal: body.match(/<td class="line-subtotal[^"]*">([^<]*)<\/td>/)[1].trim(),
      outOfStock: /Out of stock/.test(body),
      html: body,
    };
  }
  return rows;
}
function cartSubtotal(html) {
  const match = html.match(/<dd class="cart-subtotal[^"]*">([^<]*)<\/dd>/);
  assert.ok(match, 'cart page shows a subtotal');
  return match[1].trim();
}
function linesInDatabase(email) {
  return db
    .prepare(
      `SELECT ci.product_id, ci.quantity FROM cart_items ci
       JOIN carts c ON c.id = ci.cart_id JOIN users u ON u.id = c.user_id
       WHERE u.email = ? ORDER BY ci.product_id`,
    )
    .all(email)
    .map((row) => ({ productId: row.product_id, quantity: row.quantity }));
}

test('Add to cart puts an in-stock product in the cart, says so and updates Cart (N) (AC1)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Desk Lamp' });

  const before = await client.request('/');
  assert.equal(headerCount(before.html), 0);

  const res = await addToCart(client, id);
  assert.equal(res.status, 302);

  const page = await client.request(res.location);
  assert.match(page.html, /Added Desk Lamp \(Black\) to your cart/);
  assert.equal(headerCount(page.html), 1);

  const cart = await client.request('/cart');
  assert.equal(cartRows(cart.html)[id].quantity, 1);
});

test('Add to cart goes back to the page it came from, but never to another site (AC1)', async () => {
  const client = createClient(server.base);
  const id = makeProduct();
  const sameSite = await addToCart(client, id, 1, { referer: `${server.base}/privacy?x=1` });
  assert.equal(sameSite.location, '/privacy?x=1');

  const otherSite = await addToCart(client, id, 1, { referer: 'https://evil.example/steal' });
  assert.equal(otherSite.location, '/cart');

  const sneaky = await addToCart(client, id, 1, { referer: `${server.base}//evil.example/steal` });
  assert.equal(sneaky.location, '/cart');

  const none = await addToCart(client, id, 1);
  assert.equal(none.location, '/cart');
});

test('adding a product already in the cart raises its quantity, no second line (AC2)', async () => {
  const client = createClient(server.base);
  const id = makeProduct();
  await addToCart(client, id);
  await addToCart(client, id, 2);
  const cart = await client.request('/cart');
  const rows = cartRows(cart.html);
  assert.equal(Object.keys(rows).length, 1);
  assert.equal(rows[id].quantity, 3);
  assert.equal(headerCount(cart.html), 1);
});

test('the cart page lists name, colour/size, price, quantity, line subtotal and subtotal (AC3)', async () => {
  const client = createClient(server.base);
  const shirt = makeProduct({ name: 'Linen Shirt', priceCents: 2499, colour: 'Blue', size: 'M' });
  const phones = makeProduct({ name: 'Studio Headphones', priceCents: 7999, colour: 'Black' });
  await addToCart(client, phones, 1);
  await addToCart(client, shirt, 2);

  const cart = await client.request('/cart');
  assert.equal(cart.status, 200);
  assert.match(cart.html, /<h1[^>]*>Your Cart \(2 items\)<\/h1>/);
  for (const heading of ['Product', 'Price', 'Quantity', 'Subtotal']) {
    assert.match(cart.html, new RegExp(`<th[^>]*>${heading}</th>`));
  }
  const rows = cartRows(cart.html);
  assert.match(rows[shirt].html, /Linen Shirt/);
  assert.match(rows[shirt].html, /Colour: Blue/);
  assert.match(rows[shirt].html, /Size: M/);
  assert.match(rows[shirt].html, /\$24\.99/);
  assert.equal(rows[shirt].quantity, 2);
  assert.equal(rows[shirt].lineSubtotal, '$49.98');
  assert.equal(rows[phones].lineSubtotal, '$79.99');
  assert.equal(cartSubtotal(cart.html), '$129.97');
  assert.match(cart.html, /Order Summary/);
  assert.match(cart.html, /Continue shopping/);
});

test('the cart page leaves shipping, tax and the total to checkout, and has no promo code or wishlist yet', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const cart = await client.request('/cart');
  const main = cart.html.slice(cart.html.indexOf('<main'), cart.html.indexOf('</main>'));
  // UI-2 added Proceed to Checkout and says shipping and tax are added there.
  assert.match(main, /Shipping and tax are added at checkout\./);
  assert.doesNotMatch(main, /Promo|\bTotal\b|wishlist/i);
});

test('+ and - change the quantity and the subtotals; - is disabled at 1 (AC4)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ priceCents: 1000, stock: 5 });
  await addToCart(client, id);

  let cart = await client.request('/cart');
  assert.match(cartRows(cart.html)[id].html, /<button[^>]*value="minus"[^>]*disabled/);

  const plus = await updateCart(client, id, { action: 'plus' });
  assert.equal(plus.status, 302);
  assert.equal(plus.location, '/cart');
  cart = await client.request('/cart');
  assert.equal(cartRows(cart.html)[id].quantity, 2);
  assert.equal(cartRows(cart.html)[id].lineSubtotal, '$20.00');
  assert.equal(cartSubtotal(cart.html), '$20.00');
  assert.doesNotMatch(cartRows(cart.html)[id].html, /<button[^>]*value="minus"[^>]*disabled/);

  await updateCart(client, id, { action: 'minus' });
  cart = await client.request('/cart');
  assert.equal(cartRows(cart.html)[id].quantity, 1);
  assert.equal(cartSubtotal(cart.html), '$10.00');

  // - at 1 does not remove the line or go to 0.
  await updateCart(client, id, { action: 'minus' });
  cart = await client.request('/cart');
  assert.equal(cartRows(cart.html)[id].quantity, 1);
});

test('the quantity cannot go above stock: + at stock and a bigger quantity show "Only N left" (AC4)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ stock: 2 });
  await addToCart(client, id, 2);

  let cart = await client.request('/cart');
  assert.match(cartRows(cart.html)[id].html, /<button[^>]*value="plus"[^>]*disabled/);
  // + is disabled at stock, so the row itself says why (no flash message on this first visit).
  assert.equal(cart.html.match(/Only 2 left/g).length, 1);
  assert.match(cartRows(cart.html)[id].html, /Only 2 left/);
  // The note is tied to the disabled + so screen readers hear why (a real attribute, not escaped text).
  assert.match(cartRows(cart.html)[id].html, new RegExp(`<button[^>]*value="plus"[^>]*aria-describedby="stock-note-${id}"`));
  assert.match(cartRows(cart.html)[id].html, new RegExp(`id="stock-note-${id}"`));

  await updateCart(client, id, { action: 'plus' });
  cart = await client.request('/cart');
  assert.match(cart.html, /Only 2 left/);
  assert.equal(cartRows(cart.html)[id].quantity, 2);

  await updateCart(client, id, { quantity: '9' });
  cart = await client.request('/cart');
  assert.match(cart.html, /Only 2 left/);
  assert.equal(cartRows(cart.html)[id].quantity, 2);
});

test('below stock the row has no "Only N left" note and + is enabled (AC4)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ stock: 5 });
  await addToCart(client, id, 2);
  const row = cartRows((await client.request('/cart')).html)[id].html;
  assert.doesNotMatch(row, /Only \d+ left/);
  assert.doesNotMatch(row, /<button[^>]*value="plus"[^>]*disabled/);
});

test('Remove deletes the line and the subtotal updates (AC5)', async () => {
  const client = createClient(server.base);
  const keep = makeProduct({ name: 'Keep Me', priceCents: 500 });
  const drop = makeProduct({ name: 'Drop Me', priceCents: 700 });
  await addToCart(client, keep);
  await addToCart(client, drop);

  const res = await removeFromCart(client, drop);
  assert.equal(res.status, 302);
  assert.equal(res.location, '/cart');
  const cart = await client.request('/cart');
  assert.match(cart.html, /Removed Drop Me \(Black\) from your cart/);
  const rows = cartRows(cart.html);
  assert.deepEqual(Object.keys(rows), [String(keep)]);
  assert.equal(cartSubtotal(cart.html), '$5.00');
  assert.equal(headerCount(cart.html), 1);
});

test('an empty cart says so and links to Continue shopping (AC6)', async () => {
  const client = createClient(server.base);
  const cart = await client.request('/cart');
  assert.equal(cart.status, 200);
  assert.match(cart.html, /Your cart is empty/);
  assert.match(cart.html, /<a[^>]*href="\/products"[^>]*>[^<]*Continue shopping/);
  assert.doesNotMatch(cart.html, /<table/);

  // Removing the last line gives the same empty page.
  const id = makeProduct();
  await addToCart(client, id);
  await removeFromCart(client, id);
  assert.match((await client.request('/cart')).html, /Your cart is empty/);
});

test('an out-of-stock product cannot be added (AC7)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Sold Out Speaker', stock: 0 });
  const res = await addToCart(client, id);
  const page = await client.request(res.location);
  assert.match(page.html, /Sorry, Sold Out Speaker \(Black\) is out of stock\./);
  assert.equal(headerCount(page.html), 0);
  assert.match((await client.request('/cart')).html, /Your cart is empty/);
});

test('adding more than stock is capped at stock with "Only N left" (AC8)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Rare Book', stock: 3 });
  await addToCart(client, id, 2);
  const res = await addToCart(client, id, 5);
  const page = await client.request(res.location);
  assert.match(page.html, /Only 3 left/);
  assert.equal(cartRows(page.html)[id].quantity, 3);

  // A first add above stock is capped too.
  const other = createClient(server.base);
  await addToCart(other, id, 50);
  const cart = await other.request('/cart');
  assert.match(cart.html, /Only 3 left/);
  assert.equal(cartRows(cart.html)[id].quantity, 3);
});

test('when stock drops below the cart quantity, the quantity is lowered with a message (AC9)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Shrinking Stock', priceCents: 1000, stock: 5 });
  await addToCart(client, id, 4);
  setStock(id, 2);

  const cart = await client.request('/cart');
  assert.match(cart.html, /Only 2 left of Shrinking Stock \(Black\)/);
  assert.equal(cartRows(cart.html)[id].quantity, 2);
  assert.equal(cartSubtotal(cart.html), '$20.00');

  // The lower quantity is kept, so the message is not shown again.
  const again = await client.request('/cart');
  assert.doesNotMatch(again.html, /Only 2 left of Shrinking Stock/);
  assert.equal(cartRows(again.html)[id].quantity, 2);
});

test('a line whose product sells out stays visible as Out of stock, outside the subtotal, and can be removed (AC9)', async () => {
  const client = createClient(server.base);
  const gone = makeProduct({ name: 'Gone Gadget', priceCents: 5000, stock: 3 });
  const fine = makeProduct({ name: 'Fine Gadget', priceCents: 1500, stock: 3 });
  await addToCart(client, gone, 2);
  await addToCart(client, fine, 1);
  setStock(gone, 0);

  let cart = await client.request('/cart');
  const rows = cartRows(cart.html);
  assert.equal(rows[gone].outOfStock, true);
  assert.equal(rows[fine].outOfStock, false);
  assert.equal(cartSubtotal(cart.html), '$15.00');
  assert.equal(headerCount(cart.html), 2);
  // On a sold-out line both - and + are disabled, and there is no "Only N left" note.
  assert.match(rows[gone].html, /<button[^>]*value="minus"[^>]*disabled/);
  assert.match(rows[gone].html, /<button[^>]*value="plus"[^>]*disabled/);
  assert.doesNotMatch(rows[gone].html, /Only \d+ left/);

  // Its quantity cannot be raised while it is out of stock.
  await updateCart(client, gone, { action: 'plus' });
  cart = await client.request('/cart');
  assert.match(cart.html, /Sorry, Gone Gadget \(Black\) is out of stock\./);

  await removeFromCart(client, gone);
  cart = await client.request('/cart');
  assert.deepEqual(Object.keys(cartRows(cart.html)), [String(fine)]);
});

test('a bad product id or quantity shows a clear message and changes nothing (AC10)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ stock: 5 });
  await addToCart(client, id, 2);

  const badAdds = [
    [{ productId: '999999' }, /could not find that product/],
    [{ productId: 'abc' }, /could not find that product/],
    [{}, /could not find that product/],
    [{ productId: String(id), quantity: '0' }, /quantity of 1 or more/],
    [{ productId: String(id), quantity: '-3' }, /quantity of 1 or more/],
    [{ productId: String(id), quantity: '1.5' }, /quantity of 1 or more/],
    [{ productId: String(id), quantity: 'lots' }, /quantity of 1 or more/],
    [{ productId: String(id), quantity: '99999999999999999999999' }, /quantity of 1 or more/],
  ];
  for (const [form, message] of badAdds) {
    const res = await client.request('/cart/add', { method: 'POST', form });
    assert.equal(res.status, 302);
    const page = await client.request(res.location);
    assert.match(page.html, message, `message for ${JSON.stringify(form)}`);
  }

  const badUpdates = [
    [{ productId: 'abc', action: 'plus' }, /could not find that product/],
    [{ productId: String(makeProduct()), action: 'plus' }, /not in your cart/],
    [{ productId: String(id), quantity: '0' }, /quantity of 1 or more/],
    [{ productId: String(id), action: 'jump' }, /quantity of 1 or more/],
    [{ productId: 'abc' }, /could not find that product/],
  ];
  for (const [form, message] of badUpdates) {
    await client.request('/cart/update', { method: 'POST', form });
    const page = await client.request('/cart');
    assert.match(page.html, message, `message for update ${JSON.stringify(form)}`);
  }
  await client.request('/cart/remove', { method: 'POST', form: { productId: 'x' } });
  assert.match((await client.request('/cart')).html, /could not find that product/);

  const cart = await client.request('/cart');
  const rows = cartRows(cart.html);
  assert.deepEqual(Object.keys(rows), [String(id)]);
  assert.equal(rows[id].quantity, 2);
});

test('a guest cart lives in the session and persists across pages (AC11)', async () => {
  const client = createClient(server.base);
  const id = makeProduct();
  await addToCart(client, id, 2);
  assert.ok(client.cookies['connect.sid'], 'guest has a session cookie');

  for (const path of ['/', '/privacy', '/account', '/cart']) {
    const page = await client.request(path);
    assert.equal(headerCount(page.html), 1, `Cart (1) on ${path}`);
  }
  assert.equal(cartRows((await client.request('/cart')).html)[id].quantity, 2);

  // Nothing is written to the database for a guest.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cart_items WHERE product_id = ?').get(id).n, 0);

  // A different visitor has their own cart.
  const stranger = createClient(server.base);
  assert.equal(headerCount((await stranger.request('/')).html), 0);
});

test("a logged-in user's cart is saved in the database and survives log out and log in (AC12)", async () => {
  const client = createClient(server.base);
  const email = newEmail();
  await signUp(client, email);
  const a = makeProduct();
  const b = makeProduct();
  await addToCart(client, a, 2);
  await addToCart(client, b, 1);
  assert.deepEqual(linesInDatabase(email), [{ productId: a, quantity: 2 }, { productId: b, quantity: 1 }]);

  await updateCart(client, a, { action: 'plus' });
  await removeFromCart(client, b);
  assert.deepEqual(linesInDatabase(email), [{ productId: a, quantity: 3 }]);

  await logOut(client);
  const loggedOut = await client.request('/cart');
  assert.match(loggedOut.html, /Your cart is empty/);
  assert.equal(headerCount(loggedOut.html), 0);

  // Log in from a brand-new browser: the cart is still there.
  const otherBrowser = createClient(server.base);
  await logIn(otherBrowser, email);
  const cart = await otherBrowser.request('/cart');
  assert.equal(cartRows(cart.html)[a].quantity, 3);
  assert.equal(headerCount(cart.html), 1);
});

test('on log in the guest cart merges into the account cart, capped at stock, then is cleared (AC13)', async () => {
  const email = newEmail();
  const both = makeProduct({ name: 'In Both Carts', stock: 4 });
  const accountOnly = makeProduct({ name: 'Account Only' });
  const guestOnly = makeProduct({ name: 'Guest Only' });
  const soldOut = makeProduct({ name: 'Sells Out Soon', stock: 5 });

  // The account already has a saved cart.
  const first = createClient(server.base);
  await signUp(first, email);
  await addToCart(first, both, 3);
  await addToCart(first, accountOnly, 1);
  await logOut(first);

  // As a guest, add more of the same product plus new ones.
  const guest = createClient(server.base);
  await addToCart(guest, both, 3);
  await addToCart(guest, guestOnly, 2);
  await addToCart(guest, soldOut, 1);
  setStock(soldOut, 0);

  await logIn(guest, email);
  const home = await guest.request('/');
  assert.match(home.html, /Only 4 left of In Both Carts \(Black\)/);
  assert.match(home.html, /Sorry, Sells Out Soon \(Black\) is out of stock\./);

  assert.deepEqual(linesInDatabase(email), [
    { productId: both, quantity: 4 },
    { productId: accountOnly, quantity: 1 },
    { productId: guestOnly, quantity: 2 },
    // A sold-out line is kept (marked Out of stock on the cart page), the same as in an account cart.
    { productId: soldOut, quantity: 1 },
  ]);
  assert.equal(headerCount(home.html), 4);
  const merged = cartRows((await guest.request('/cart')).html);
  assert.equal(merged[soldOut].outOfStock, true);

  // The guest cart is cleared: logging out shows an empty cart, and logging in again adds nothing twice.
  await logOut(guest);
  assert.match((await guest.request('/cart')).html, /Your cart is empty/);
  await logIn(guest, email);
  assert.deepEqual(linesInDatabase(email).map((line) => line.quantity), [4, 1, 2, 1]);
});

test('on sign-up the guest cart becomes the new account cart (AC13)', async () => {
  const email = newEmail();
  const id = makeProduct({ name: 'Bought Before Sign-up' });
  const client = createClient(server.base);
  await addToCart(client, id, 2);
  await signUp(client, email);

  assert.deepEqual(linesInDatabase(email), [{ productId: id, quantity: 2 }]);
  const home = await client.request('/');
  assert.match(home.html, /Account created - welcome, Ada/);
  assert.equal(headerCount(home.html), 1);

  await logOut(client);
  assert.match((await client.request('/cart')).html, /Your cart is empty/);
});

test('a failed log-in does not touch the guest cart (AC13)', async () => {
  const client = createClient(server.base);
  const id = makeProduct();
  await addToCart(client, id, 1);
  await client.request('/login', { method: 'POST', form: { email: 'nobody@example.com', password: 'Wrong#123' } });
  const cart = await client.request('/cart');
  assert.equal(cartRows(cart.html)[id].quantity, 1);
});

test('Cart (N) counts lines, not units, on every page, and marks the cart page as current (AC14)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct(), 3);
  await addToCart(client, makeProduct(), 2);
  for (const path of ['/', '/account', '/terms', '/no-such-page', '/cart']) {
    const page = await client.request(path);
    assert.equal(headerCount(page.html), 2, `Cart (2) on ${path}`);
  }
  const cart = await client.request('/cart');
  assert.match(cart.html, /<a class="nav-link active" href="\/cart" aria-current="page">Cart/);
  const home = await client.request('/');
  assert.doesNotMatch(home.html, /href="\/cart" aria-current/);
});

test('the stepper and Remove have accessible labels naming the product (AC15)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Label Check' });
  await addToCart(client, id, 2);
  const row = cartRows((await client.request('/cart')).html)[id].html;
  assert.match(row, /aria-label="Decrease quantity of Label Check \(Black\)"/);
  assert.match(row, /aria-label="Increase quantity of Label Check \(Black\)"/);
  assert.match(row, /aria-label="Remove Label Check \(Black\) from cart"/);
  // Real buttons inside forms, so they work with the keyboard and without JavaScript.
  assert.match(row, /<form[^>]*action="\/cart\/update"[^>]*method="post"/);
  assert.match(row, /<form[^>]*action="\/cart\/remove"[^>]*method="post"/);
});

test('the product page has Add to cart, disabled when out of stock', async () => {
  const inStock = makeProduct({ name: 'Page In Stock' });
  const outOfStock = makeProduct({ name: 'Page Sold Out', stock: 0 });
  const client = createClient(server.base);
  const inStockPage = await client.request(`/products/${inStock}`);
  assert.match(inStockPage.html, new RegExp(`name="productId" value="${inStock}"`));
  assert.match(inStockPage.html, /aria-label="Add Page In Stock \(Black\) to cart"/);
  const soldOutPage = await client.request(`/products/${outOfStock}`);
  assert.match(soldOutPage.html, /<button[^>]*disabled[^>]*>Out of stock<\/button>/);
});

test('cart names are HTML-escaped', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: '<b>Bold</b> Box' });
  await addToCart(client, id);
  const cart = await client.request('/cart');
  assert.doesNotMatch(cart.html, /<b>Bold<\/b>/);
  assert.match(cart.html, /&lt;b&gt;Bold&lt;\/b&gt; Box/);
});

test('two variants of one product get labels and messages that say which one (AC1, AC7, AC8, AC15)', async () => {
  const client = createClient(server.base);
  const black = makeProduct({ name: 'Twin Headphones', colour: 'Black', stock: 5 });
  const white = makeProduct({ name: 'Twin Headphones', colour: 'White', stock: 2 });
  const red = makeProduct({ name: 'Twin Headphones', colour: 'Red', stock: 0 });
  const shirt = makeProduct({ name: 'Twin Shirt', colour: 'Blue', size: 'M' });
  const plain = makeProduct({ name: 'Plain Book', colour: null });

  let page = await client.request((await addToCart(client, white)).location);
  assert.match(page.html, /Added Twin Headphones \(White\) to your cart/);
  page = await client.request((await addToCart(client, white, 5)).location);
  assert.match(page.html, /Only 2 left of Twin Headphones \(White\)/);
  page = await client.request((await addToCart(client, red)).location);
  assert.match(page.html, /Sorry, Twin Headphones \(Red\) is out of stock\./);
  await addToCart(client, black);
  page = await client.request((await addToCart(client, shirt)).location);
  assert.match(page.html, /Added Twin Shirt \(Blue, M\) to your cart/);
  page = await client.request((await addToCart(client, plain)).location);
  assert.match(page.html, /Added Plain Book to your cart/);

  const rows = cartRows((await client.request('/cart')).html);
  assert.match(rows[black].html, /aria-label="Remove Twin Headphones \(Black\) from cart"/);
  assert.match(rows[white].html, /aria-label="Remove Twin Headphones \(White\) from cart"/);
  assert.match(rows[white].html, /aria-label="Increase quantity of Twin Headphones \(White\)"/);
  assert.match(rows[black].html, /aria-label="Decrease quantity of Twin Headphones \(Black\)"/);
  assert.match(rows[shirt].html, /aria-label="Remove Twin Shirt \(Blue, M\) from cart"/);
  assert.match(rows[plain].html, /aria-label="Remove Plain Book from cart"/);

  // The add-to-cart button uses the same label.
  const shirtPage = await client.request(`/products/${shirt}`);
  assert.match(shirtPage.html, /aria-label="Add Twin Shirt \(Blue, M\) to cart"/);
});

test('a message is not lost when a second form is sent before the next page loads', async () => {
  const client = createClient(server.base);
  const first = makeProduct({ name: 'Quick One', colour: null });
  const second = makeProduct({ name: 'Quick Two', colour: null });
  // Two Add to cart POSTs back to back (a fast double-submit), then the page.
  await addToCart(client, first);
  await addToCart(client, second);
  const page = await client.request('/cart');
  assert.match(page.html, /Added Quick One to your cart/);
  assert.match(page.html, /Added Quick Two to your cart/);
  // Shown once, then gone.
  assert.doesNotMatch((await client.request('/cart')).html, /Added Quick/);
});

test('a merge that fails half-way saves nothing and keeps the guest cart (AC13)', () => {
  // Called directly: through the app a broken guest item cannot happen, but a database error
  // half-way must never leave half a merge behind (a retry would then add items twice).
  const { mergeGuestCart } = require('../lib/cart');
  const user = db
    .prepare(`INSERT INTO users (first_name, last_name, email, password_hash) VALUES ('Tx', 'Test', ?, 'x')`)
    .run(newEmail());
  const userId = Number(user.lastInsertRowid);
  const good = makeProduct({ stock: 10 });
  const bad = makeProduct({ stock: 10 });
  // quantity -5 breaks the cart_items CHECK (quantity > 0) on the second item
  const guestCart = [{ productId: good, quantity: 2 }, { productId: bad, quantity: -5 }];
  const req = { session: { cart: guestCart } };

  assert.throws(() => mergeGuestCart(req, userId), /CHECK/);
  const saved = db
    .prepare('SELECT COUNT(*) AS n FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ?')
    .get(userId);
  assert.equal(saved.n, 0, 'the first item must not stay saved on its own');
  assert.deepEqual(req.session.cart, guestCart, 'the guest cart must be kept so nothing is lost');
});
