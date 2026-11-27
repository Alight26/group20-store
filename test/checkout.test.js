// Integration tests for UI-2 Checkout: Proceed to Checkout, the S5 checkout page, validation,
// the mock payment, placing the order, and the S6 confirmation page with who may see it.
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
    .run(name || `Checkout Product ${productNumber}`, priceCents, colour, size, stock);
  return Number(result.lastInsertRowid);
}
function setStock(productId, stock) {
  db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(stock, productId);
}
function stockOf(productId) {
  return db.prepare('SELECT stock FROM products WHERE id = ?').get(productId).stock;
}
function countOrders() {
  return db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
}
function findOrder(id) {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
}

let emailNumber = 0;
function newEmail() {
  emailNumber += 1;
  return `checkout${emailNumber}@example.com`;
}
async function signUp(client, email, firstName = 'Ada') {
  const res = await client.request('/register', { method: 'POST', form: validForm({ email, firstName }) });
  assert.equal(res.status, 302, 'sign-up worked');
}
async function logIn(client, email) {
  const res = await client.request('/login', { method: 'POST', form: { email, password: 'Secret#123' } });
  assert.equal(res.status, 302, 'log-in worked');
}

function addToCart(client, productId, quantity = 1) {
  return client.request('/cart/add', { method: 'POST', form: { productId: String(productId), quantity: String(quantity) } });
}

// A checkout form that passes every rule; tests change one field at a time.
function checkoutForm(overrides = {}) {
  return {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    street: '75 University Ave W',
    city: 'Waterloo',
    province: 'ON',
    postalCode: 'N2L 3C5',
    phone: '519-884-1970',
    shippingMethod: 'standard',
    cardNumber: '4242 4242 4242 4242',
    cardExpiry: '12/30',
    cardCvv: '987',
    cardName: 'Ada Lovelace',
    ...overrides,
  };
}
function placeOrder(client, overrides) {
  return client.request('/checkout', { method: 'POST', form: checkoutForm(overrides) });
}
// Places an order and returns its id (from the /orders/<id> redirect).
async function placeOrderOk(client, overrides) {
  const res = await placeOrder(client, overrides);
  assert.equal(res.status, 302, `order placed (got ${res.status})`);
  const match = res.location.match(/^\/orders\/(\d+)$/);
  assert.ok(match, `redirects to the order page, got ${res.location}`);
  return Number(match[1]);
}

function mainOf(html) {
  return html.slice(html.indexOf('<main'), html.indexOf('</main>'));
}
// The Order Summary figures on S5: { subtotal, shipping, tax, total }.
function summaryFigures(html) {
  const figure = (name) => {
    const match = html.match(new RegExp(`id="summary-${name}"[^>]*>([^<]*)<`));
    assert.ok(match, `summary shows ${name}`);
    return match[1].trim();
  };
  return { subtotal: figure('subtotal'), shipping: figure('shipping'), tax: figure('tax'), total: figure('total') };
}

// ---------- AC1: Proceed to Checkout, empty cart ----------

test('the cart page has Proceed to Checkout (AC1)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const cart = await client.request('/cart');
  assert.match(cart.html, /<a href="\/checkout"[^>]*>Proceed to Checkout<\/a>/);
});

test('an empty cart sends /checkout back to the cart with a message (AC1)', async () => {
  const client = createClient(server.base);
  for (const method of ['GET', 'POST']) {
    const res = method === 'GET' ? await client.request('/checkout') : await placeOrder(client);
    assert.equal(res.status, 302, method);
    assert.equal(res.location, '/cart', method);
    const cart = await client.request('/cart');
    assert.match(cart.html, /Your cart is empty\. Add something before checking out\./, method);
  }
});

// ---------- AC2: the S5 page ----------

test('a guest sees the guest banner with a log-in link, the three sections and the Order Summary (AC2)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Wireless Headphones X1', priceCents: 7999, colour: 'Black' });
  await addToCart(client, id, 2);

  const res = await client.request('/checkout');
  assert.equal(res.status, 200);
  const main = mainOf(res.html);
  assert.match(main, /<h1[^>]*>Checkout<\/h1>/);
  assert.match(main, /Checking out as guest\./);
  // The log-in link brings the customer back to checkout afterwards (see the next test).
  assert.match(main, /<a href="\/account\?next=\/checkout"[^>]*>Log in<\/a>/);
  assert.doesNotMatch(main, /deleted after the order/, 'no guest-data deletion claim');
  for (const heading of ['1. Shipping Information', '2. Shipping Method', '3. Payment', 'Order Summary']) {
    assert.match(main, new RegExp(`<h2[^>]*>${heading.replace('.', '\\.')}</h2>`), heading);
  }
  // Step bar: Cart > Checkout (current) > Confirmation.
  assert.match(main, /aria-current="step"[^>]*>[\s\S]*?Checkout/);
  assert.match(main, /Wireless Headphones X1 \(Black\) &times; 2/);
  assert.deepEqual(summaryFigures(main), { subtotal: '$159.98', shipping: 'FREE', tax: '$20.80', total: '$180.78' });
  assert.match(main, /<button[^>]*type="submit"[^>]*>Place Order<\/button>/);
  assert.match(main, /By placing your order you agree to the <a href="\/privacy"[^>]*>Privacy Policy<\/a>\./);
  assert.doesNotMatch(main, /PayPal/);
});

test('every input and select on S5 has a label (AC2, AC15)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const res = await client.request('/checkout');
  const main = mainOf(res.html);
  const ids = [...main.matchAll(/<(?:input|select)(?![^>]*type="hidden")[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 13, `expected the S5 fields, found ${ids.length}`);
  for (const id of ids) {
    assert.match(main, new RegExp(`<label[^>]*for="${id}"`), `#${id} has no label`);
  }
  // The province dropdown has a "choose" option plus the 13 provinces and territories.
  const select = main.match(/<select[^>]*name="province"[\s\S]*?<\/select>/)[0];
  assert.equal([...select.matchAll(/<option value="[A-Z]{2}"/g)].length, 13);
});

test('a logged-in customer sees their name and email filled in, and no guest banner (AC2)', async () => {
  const client = createClient(server.base);
  const email = newEmail();
  await signUp(client, email, 'Grace');
  await addToCart(client, makeProduct());
  const res = await client.request('/checkout');
  const main = mainOf(res.html);
  assert.doesNotMatch(main, /Checking out as guest/);
  assert.match(main, /name="fullName"[^>]*value="Grace Lovelace"/);
  assert.match(main, new RegExp(`name="email"[^>]*value="${email}"`));
});

// ---------- AC3, AC4: validation ----------

test('each missing shipping field shows its own error, linked to the field; typed values are kept (AC3)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const before = countOrders();
  const res = await placeOrder(client, { fullName: '', street: '', postalCode: '123', phone: '12', city: 'Kitchener' });
  assert.equal(res.status, 400);
  assert.equal(countOrders(), before);
  const main = mainOf(res.html);
  assert.match(main, /Please fix the highlighted fields below\./);
  for (const field of ['fullName', 'street', 'postalCode', 'phone']) {
    assert.match(main, new RegExp(`<div id="co-${field}-error" class="invalid-feedback[^"]*">[^<]+</div>`), field);
    assert.match(main, new RegExp(`id="co-${field}"[^>]*aria-invalid="true"[^>]*aria-describedby="[^"]*co-${field}-error`), field);
  }
  assert.match(main, /Please enter a postal code like A1A 1A1\./);
  assert.match(main, /Please enter a 10-digit phone number\./);
  assert.match(main, /name="city"[^>]*value="Kitchener"/);
  assert.match(main, /name="postalCode"[^>]*value="123"/);
  assert.match(main, /<option value="ON" selected>/);
  assert.doesNotMatch(main, /id="co-city-error"/);
});

test('a valid phone and postal code are shown back as typed when another field is wrong (Sprint 3 fix)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const res = await placeOrder(client, { fullName: '', phone: '519-555-0142', postalCode: 'n2l3c5' });
  assert.equal(res.status, 400);
  const main = mainOf(res.html);
  assert.match(main, /name="phone"[^>]*value="519-555-0142"/);
  assert.match(main, /name="postalCode"[^>]*value="n2l3c5"/);
});

test('after a declined card the phone is shown back as typed, and a placed order saves it cleaned', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const declined = await placeOrder(client, { cardNumber: '4000 0000 0000 0002', phone: '(519) 555-0142' });
  assert.equal(declined.status, 402);
  assert.match(mainOf(declined.html), /name="phone"[^>]*value="\(519\) 555-0142"/);

  const id = await placeOrderOk(client, { phone: '(519) 555-0142' });
  assert.equal(findOrder(id).phone, '5195550142');
});

test('card errors show per field, and the card number and CVV are never sent back (AC4)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const res = await placeOrder(client, { cardNumber: '4242 4242 4242 4241', cardExpiry: '01/20', cardCvv: '98765', cardName: '' });
  assert.equal(res.status, 400);
  const main = mainOf(res.html);
  for (const field of ['cardNumber', 'cardExpiry', 'cardCvv', 'cardName']) {
    assert.match(main, new RegExp(`id="co-${field}-error"`), field);
  }
  assert.match(main, /name="cardExpiry"[^>]*value="01\/20"/, 'expiry is kept');
  assert.doesNotMatch(res.html, /4242 4242 4242 4241|4242424242424241|98765/);
  assert.doesNotMatch(main, /name="cardNumber"[^>]*value=/);
  assert.doesNotMatch(main, /name="cardCvv"[^>]*value=/);
});

test('a valid card number is not sent back when another field has an error (AC4)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct());
  const res = await placeOrder(client, { city: '' });
  assert.equal(res.status, 400);
  assert.doesNotMatch(res.html, /4242 4242 4242 4242|4242424242424242/);
  assert.doesNotMatch(mainOf(res.html), /name="cardCvv"[^>]*value=/);
});

// ---------- AC5: totals ----------

test('Express is $12 even over $100; summary, saved order and confirmation show the same figures (AC5)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ priceCents: 12997 });
  await addToCart(client, id, 1);
  const orderId = await placeOrderOk(client, { shippingMethod: 'express' });

  const order = findOrder(orderId);
  assert.deepEqual(
    [order.subtotal_cents, order.shipping_cents, order.tax_cents, order.total_cents, order.shipping_method],
    [12997, 1200, 1846, 16043, 'express'],
  );
  const page = mainOf((await client.request(`/orders/${orderId}`)).html);
  assert.match(page, /Subtotal[\s\S]*?\$129\.97/);
  assert.match(page, /Shipping[\s\S]*?\$12\.00/);
  assert.match(page, /Tax \(13% HST\)[\s\S]*?\$18\.46/);
  assert.match(page, /Total[\s\S]*?\$160\.43/);
});

test('Standard shipping is $10 under $100 and the summary matches the saved order (AC5)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct({ priceCents: 5000 }));
  const page = await client.request('/checkout');
  assert.deepEqual(summaryFigures(mainOf(page.html)), { subtotal: '$50.00', shipping: '$10.00', tax: '$7.80', total: '$67.80' });
  // The Express option says what it would cost, so the summary can be updated by the page script.
  assert.match(page.html, /Standard \(3-5 days\) - \$10\.00/);
  assert.match(page.html, /Express \(1-2 days\) - \$12\.00/);

  const orderId = await placeOrderOk(client);
  const order = findOrder(orderId);
  assert.deepEqual([order.subtotal_cents, order.shipping_cents, order.tax_cents, order.total_cents], [5000, 1000, 780, 6780]);
});

// ---------- AC6: declined card ----------

test('the test card 4000 0000 0000 0002 is declined: no order, stock unchanged, cart kept (AC6)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ stock: 4 });
  await addToCart(client, id, 2);
  const before = countOrders();

  const res = await placeOrder(client, { cardNumber: '4000 0000 0000 0002' });
  assert.equal(res.status, 402);
  assert.match(res.html, /Your card was declined\. No order was placed\./);
  assert.doesNotMatch(res.html, /4000 0000 0000 0002|4000000000000002/);
  assert.equal(countOrders(), before);
  assert.equal(stockOf(id), 4);
  const cart = await client.request('/cart');
  assert.match(cart.html, new RegExp(`data-product-id="${id}"`));
});

// ---------- AC7, AC12: a successful order ----------

test('a guest order saves the order + lines with prices paid, card brand + last 4 only, lowers stock, empties the cart (AC7, AC12)', async () => {
  const client = createClient(server.base);
  const a = makeProduct({ name: 'Paid Price Lamp', priceCents: 2500, stock: 5 });
  const b = makeProduct({ name: 'Paid Price Mug', priceCents: 1200, stock: 3 });
  await addToCart(client, a, 2);
  await addToCart(client, b, 1);

  const orderId = await placeOrderOk(client);
  const order = findOrder(orderId);
  assert.equal(order.user_id, null, 'a guest order has no account');
  assert.equal(order.email, 'ada@example.com');
  assert.equal(order.status, 'Placed');
  assert.equal(order.card_brand, 'Visa');
  assert.equal(order.card_last4, '4242');
  assert.equal(order.postal_code, 'N2L 3C5');
  assert.equal(order.phone, '5198841970');
  assert.doesNotMatch(JSON.stringify(order), /4242424242424242|987/, 'no full card number or CVV saved');

  // Changing the price later does not change what was paid.
  db.prepare('UPDATE products SET price_cents = 9999 WHERE id = ?').run(a);
  const items = db.prepare('SELECT product_id, product_label, price_cents, quantity FROM order_items WHERE order_id = ? ORDER BY id').all(orderId);
  assert.deepEqual(items.map((i) => ({ ...i })), [
    { product_id: a, product_label: 'Paid Price Lamp (Black)', price_cents: 2500, quantity: 2 },
    { product_id: b, product_label: 'Paid Price Mug (Black)', price_cents: 1200, quantity: 1 },
  ]);
  assert.equal(stockOf(a), 3);
  assert.equal(stockOf(b), 2);

  const cart = await client.request('/cart');
  assert.match(cart.html, /Your cart is empty/);
  assert.match(cart.html, /Cart \(<span class="cart-count">0<\/span>\)/);
});

test('a logged-in order is linked to the account and empties the saved cart (AC12)', async () => {
  const client = createClient(server.base);
  const email = newEmail();
  await signUp(client, email);
  await addToCart(client, makeProduct(), 1);
  const orderId = await placeOrderOk(client, { email });

  const userId = db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
  assert.equal(findOrder(orderId).user_id, userId);
  const saved = db.prepare('SELECT COUNT(*) AS n FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ?').get(userId).n;
  assert.equal(saved, 0);
});

// ---------- AC8, AC9: stock ----------

test('if stock dropped since adding, nothing is saved and the customer goes to the cart with "Only N left" (AC8)', async () => {
  const client = createClient(server.base);
  const id = makeProduct({ name: 'Scarce Clock', stock: 5 });
  await addToCart(client, id, 3);
  setStock(id, 2);
  const before = countOrders();

  const res = await placeOrder(client);
  assert.equal(res.status, 302);
  assert.equal(res.location, '/cart');
  assert.equal(countOrders(), before);
  assert.equal(stockOf(id), 2);
  const cart = await client.request('/cart');
  assert.match(cart.html, /Only 2 left of Scarce Clock \(Black\)/);
});

test('a cart with an out-of-stock line cannot be checked out; the message says to remove it (AC9)', async () => {
  const client = createClient(server.base);
  const gone = makeProduct({ name: 'Sold Out Kettle', stock: 3 });
  await addToCart(client, makeProduct(), 1);
  await addToCart(client, gone, 1);
  setStock(gone, 0);
  const before = countOrders();

  for (const method of ['GET', 'POST']) {
    const res = method === 'GET' ? await client.request('/checkout') : await placeOrder(client);
    assert.equal(res.status, 302, method);
    assert.equal(res.location, '/cart', method);
    const cart = await client.request('/cart');
    assert.match(cart.html, /Sold Out Kettle \(Black\) is out of stock\. Please remove it from your cart before checking out\./, method);
  }
  assert.equal(countOrders(), before);

  // The cart page explains why the button cannot be used.
  const cart = await client.request('/cart');
  assert.match(cart.html, /<button[^>]*disabled[^>]*aria-describedby="checkout-note"[^>]*>Proceed to Checkout<\/button>/);
  assert.match(cart.html, /id="checkout-note"[^>]*>Remove out-of-stock items to check out\./);
});

// ---------- AC10, AC11: the confirmation page ----------

test('the confirmation shows the thank-you banner, order number, items, address, card and totals (AC10)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct({ name: 'Confirm Speaker', priceCents: 4000 }), 2);
  const res = await placeOrder(client);
  const orderId = Number(res.location.split('/').pop());

  const page = await client.request(res.location);
  assert.equal(page.status, 200);
  const main = mainOf(page.html);
  assert.match(main, /Thank you! Your order has been placed\./);
  assert.match(main, new RegExp(`Order #G20-${orderId}`));
  assert.match(main, /<a href="\/products"[^>]*>Continue Shopping<\/a>/);
  assert.match(main, /Confirm Speaker \(Black\) &times; 2[\s\S]*?\$80\.00/);
  assert.match(main, /Ada Lovelace[\s\S]*?75 University Ave W[\s\S]*?Waterloo, ON N2L 3C5/);
  assert.match(main, /Visa &bull;&bull;&bull;&bull; 4242/);
  assert.match(main, /Status[\s\S]*?Placed/);
  assert.doesNotMatch(main, /email has been sent|confirmation email/i, 'no email is claimed');

  // The banner is for the moment the order is placed; looking again shows the order without it.
  const again = mainOf((await client.request(`/orders/${orderId}`)).html);
  assert.doesNotMatch(again, /Thank you!/);
  assert.match(again, new RegExp(`Order #G20-${orderId}`));
});

test('only whoever placed an order can see it; anyone else gets 404 (AC11)', async () => {
  // A guest's order: the same session can see it, another browser cannot.
  const guest = createClient(server.base);
  await addToCart(guest, makeProduct(), 1);
  const guestOrder = await placeOrderOk(guest);
  assert.equal((await guest.request(`/orders/${guestOrder}`)).status, 200);
  assert.equal((await createClient(server.base).request(`/orders/${guestOrder}`)).status, 404);

  // An account's order: the owner can see it, another account and the owner's logged-out browser cannot.
  const owner = createClient(server.base);
  const ownerEmail = newEmail();
  await signUp(owner, ownerEmail);
  await addToCart(owner, makeProduct(), 1);
  const userOrder = await placeOrderOk(owner);
  assert.equal((await owner.request(`/orders/${userOrder}`)).status, 200);

  const other = createClient(server.base);
  await signUp(other, newEmail());
  const otherView = await other.request(`/orders/${userOrder}`);
  assert.equal(otherView.status, 404);
  assert.doesNotMatch(otherView.html, /Ada Lovelace|75 University/);
  assert.equal((await other.request(`/orders/${guestOrder}`)).status, 404);

  await owner.request('/logout', { method: 'POST' });
  assert.equal((await owner.request(`/orders/${userOrder}`)).status, 404);
  await logIn(owner, ownerEmail);
  assert.equal((await owner.request(`/orders/${userOrder}`)).status, 200);

  for (const bad of ['999999', 'abc', '0']) {
    assert.equal((await owner.request(`/orders/${bad}`)).status, 404, bad);
  }
});

test('a guest who logs in after ordering can still see that order (AC11, AC13)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct(), 1);
  const orderId = await placeOrderOk(client);
  await signUp(client, newEmail());
  assert.equal((await client.request(`/orders/${orderId}`)).status, 200);
});

// ---------- Double-clicking Place Order (round 2 finding) ----------

test('a second Place Order right after the first lands on that order, not on the empty cart (AC7, AC10)', async () => {
  // A double-click sends the form twice. The browser shows the answer to the LAST request,
  // so that one must also lead to the confirmation, and must not place a second order.
  const client = createClient(server.base);
  const productId = makeProduct({ stock: 5 });
  await addToCart(client, productId, 1);
  const before = countOrders();

  const orderId = await placeOrderOk(client);
  const second = await placeOrder(client);
  assert.equal(second.status, 302);
  assert.equal(second.location, `/orders/${orderId}`);
  assert.equal(countOrders(), before + 1, 'only one order saved');
  assert.equal(stockOf(productId), 4, 'stock lowered once');

  const page = await client.request(second.location);
  assert.equal(page.status, 200);
  assert.match(mainOf(page.html), /Thank you! Your order has been placed\./);
  assert.match(mainOf(page.html), new RegExp(`G20-${orderId}`));
  assert.doesNotMatch((await client.request('/cart')).html, /Your cart is empty\. Add something before checking out\./);
});

test('the same works for a logged-in customer (AC7, AC12)', async () => {
  const client = createClient(server.base);
  await signUp(client, newEmail());
  await addToCart(client, makeProduct(), 1);
  const orderId = await placeOrderOk(client);
  const second = await placeOrder(client);
  assert.equal(second.location, `/orders/${orderId}`);
});

test('once the confirmation has been seen, an empty-cart Place Order goes back to the cart as usual (AC1)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct(), 1);
  const orderId = await placeOrderOk(client);
  assert.equal((await client.request(`/orders/${orderId}`)).status, 200);
  const later = await placeOrder(client);
  assert.equal(later.location, '/cart');
});

test('the Place Order button is disabled while the order is being placed (AC7)', async () => {
  const client = createClient(server.base);
  await addToCart(client, makeProduct(), 1);
  const html = (await client.request('/checkout')).html;
  assert.match(html, /id="place-order"/);
  assert.match(html, /placeOrder\.disabled = true/);
});

// ---------- Log in from the guest banner (round 2 nit) ----------

test('logging in from the checkout guest banner comes back to checkout with the merged cart (AC2)', async () => {
  const email = newEmail();
  await signUp(createClient(server.base), email);

  const client = createClient(server.base);
  await addToCart(client, makeProduct({ name: 'Banner Lamp' }), 1);
  const account = await client.request('/account?next=/checkout');
  assert.match(account.html, /<input type="hidden" name="next" value="\/checkout">/);

  const res = await client.request('/login', { method: 'POST', form: { email, password: 'Secret#123', next: '/checkout' } });
  assert.equal(res.status, 302);
  assert.equal(res.location, '/checkout');
  const page = await client.request('/checkout');
  assert.equal(page.status, 200);
  assert.match(mainOf(page.html), /Banner Lamp/);
});
