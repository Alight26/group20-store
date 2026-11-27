// Integration tests for REP-4 Inventory: manager-only access, the log-in redirect, the S11
// inventory page (status badges, summary tiles, filters), restocking, and that the stock a manager
// sees always matches what customers see. The real app runs on a free port with an in-memory database.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { startServer, createClient, validForm, db } = require('./helpers/server');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

const MANAGER_PASSWORD = 'Manager#2026';
let emailNumber = 0;

// A manager account made straight in the database (sign-up always makes customers).
async function managerClient() {
  emailNumber += 1;
  const email = `boss${emailNumber}@example.com`;
  db.prepare(
    `INSERT INTO users (first_name, last_name, email, password_hash, role)
     VALUES ('Store', 'Manager', ?, ?, 'manager')`,
  ).run(email, await bcrypt.hash(MANAGER_PASSWORD, 4));
  const client = createClient(server.base);
  const res = await client.request('/login', { method: 'POST', form: { email, password: MANAGER_PASSWORD } });
  assert.equal(res.status, 302, 'manager log-in worked');
  return { client, email, loginRes: res };
}

async function customerClient() {
  emailNumber += 1;
  const client = createClient(server.base);
  const res = await client.request('/register', {
    method: 'POST', form: validForm({ email: `shopper${emailNumber}@example.com` }),
  });
  assert.equal(res.status, 302, 'sign-up worked');
  return client;
}

let productNumber = 0;
function makeProduct({ name, stock = 10, category = 'Toys', colour = 'Red', size = null } = {}) {
  productNumber += 1;
  return Number(
    db.prepare(
      `INSERT INTO products (name, category, price_cents, colour, size, stock)
       VALUES (?, ?, 2500, ?, ?, ?)`,
    ).run(name || `Stock Item ${productNumber}`, category, colour, size, stock).lastInsertRowid,
  );
}
const stockOf = (id) => db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;
const restock = (client, id, quantity, extra = {}) =>
  client.request(`/manager/inventory/${id}/restock`, { method: 'POST', form: { quantity: String(quantity), ...extra } });

// The table row for one product on the inventory page.
function rowFor(html, id) {
  const match = html.match(new RegExp(`<tr[^>]*data-product-id="${id}"[\\s\\S]*?</tr>`));
  assert.ok(match, `row for product ${id} is on the page`);
  return match[0];
}
// The number in a summary tile, found by its label.
function tile(html, label) {
  const match = html.match(new RegExp(`${label}</[^>]+>\\s*<[^>]+>(\\d+)<`));
  assert.ok(match, `tile "${label}" is on the page`);
  return Number(match[1]);
}

test('a manager who logs in lands on the Manager Panel; a customer does not (AC1)', async () => {
  const { client, loginRes } = await managerClient();
  assert.equal(loginRes.location, '/manager');
  const panel = await client.request('/manager');
  assert.equal(panel.status, 302);
  assert.equal(panel.location, '/manager/reports'); // REP-2 made Sales Reports the landing page

  const customer = createClient(server.base);
  await customer.request('/register', { method: 'POST', form: validForm({ email: 'plain@example.com' }) });
  const login = await customer.request('/login', { method: 'POST', form: { email: 'plain@example.com', password: 'Secret#123' } });
  assert.equal(login.location, '/');
});

test('a manager logging in from a ?next link still goes there', async () => {
  emailNumber += 1;
  const email = `nextboss${emailNumber}@example.com`;
  db.prepare(
    `INSERT INTO users (first_name, last_name, email, password_hash, role) VALUES ('M', 'G', ?, ?, 'manager')`,
  ).run(email, await bcrypt.hash(MANAGER_PASSWORD, 4));
  const client = createClient(server.base);
  const res = await client.request('/login', {
    method: 'POST', form: { email, password: MANAGER_PASSWORD, next: '/manager/inventory?status=low' },
  });
  assert.equal(res.location, '/manager/inventory?status=low');
});

test('logged-out visitors are sent to log in, customers get 403 (AC2)', async () => {
  const id = makeProduct({ stock: 2 });
  const guest = createClient(server.base);
  const guestPage = await guest.request('/manager/inventory');
  assert.equal(guestPage.status, 302);
  assert.equal(guestPage.location, '/account?next=%2Fmanager%2Finventory');
  const guestPost = await restock(guest, id, 5);
  assert.equal(guestPost.status, 302);
  assert.match(guestPost.location, /^\/account/);

  const customer = await customerClient();
  for (const path of ['/manager', '/manager/inventory']) {
    const res = await customer.request(path);
    assert.equal(res.status, 403, path);
    assert.match(res.html, /This area is for store managers\./);
  }
  const post = await restock(customer, id, 5);
  assert.equal(post.status, 403);
  assert.equal(stockOf(id), 2, 'a customer cannot change stock');
});

test('the inventory page lists every product with its stock and status badge (AC3, AC4)', async () => {
  const { client } = await managerClient();
  const out = makeProduct({ name: 'Badge Out', stock: 0 });
  const low = makeProduct({ name: 'Badge Low', stock: 5, colour: 'Blue', size: 'M', category: 'Clothing' });
  const ok = makeProduct({ name: 'Badge Ok', stock: 6 });

  const res = await client.request('/manager/inventory');
  assert.equal(res.status, 200);
  assert.match(res.html, /<h1[^>]*>Inventory<\/h1>/);

  const outRow = rowFor(res.html, out);
  assert.match(outRow, /Badge Out \(Red\)/);
  assert.match(outRow, />Out of stock</);
  assert.match(outRow, />0</);

  const lowRow = rowFor(res.html, low);
  assert.match(lowRow, /Badge Low \(Blue, M\)/);
  assert.match(lowRow, /Clothing/);
  assert.match(lowRow, /\$25\.00/);
  assert.match(lowRow, />Low</);

  assert.match(rowFor(res.html, ok), />OK</);
});

test('summary tiles count all products, low stock (1-5) and out of stock (AC5)', async () => {
  const { client } = await managerClient();
  const before = (await client.request('/manager/inventory')).html;
  const total = tile(before, 'Total products');
  const lowCount = tile(before, 'Low stock \\(5 or fewer\\)');
  const outCount = tile(before, 'Out of stock');

  makeProduct({ stock: 0 });
  makeProduct({ stock: 1 });
  makeProduct({ stock: 5 });
  makeProduct({ stock: 50 });

  const after = (await client.request('/manager/inventory')).html;
  assert.equal(tile(after, 'Total products'), total + 4);
  assert.equal(tile(after, 'Low stock \\(5 or fewer\\)'), lowCount + 2);
  assert.equal(tile(after, 'Out of stock'), outCount + 1);
});

test('search, category and status filters combine, and an empty result says so (AC6)', async () => {
  const { client } = await managerClient();
  const lowBook = makeProduct({ name: 'Filterzz Low Book', stock: 3, category: 'Books' });
  const okBook = makeProduct({ name: 'Filterzz Ok Book', stock: 40, category: 'Books' });
  const lowToy = makeProduct({ name: 'Filterzz Low Toy', stock: 3, category: 'Toys' });
  const outToy = makeProduct({ name: 'Filterzz Out Toy', stock: 0, category: 'Toys' });

  const ids = (html) => [...html.matchAll(/data-product-id="(\d+)"/g)].map((m) => Number(m[1]));

  const search = await client.request('/manager/inventory?q=filterzz');
  assert.deepEqual(ids(search.html).sort(), [lowBook, okBook, lowToy, outToy].sort());

  const lowOnly = await client.request('/manager/inventory?q=filterzz&status=low');
  assert.deepEqual(ids(lowOnly.html).sort(), [lowBook, lowToy].sort());

  const lowBooks = await client.request('/manager/inventory?q=filterzz&status=low&category=Books');
  assert.deepEqual(ids(lowBooks.html), [lowBook]);

  const outOnly = await client.request('/manager/inventory?q=filterzz&status=out');
  assert.deepEqual(ids(outOnly.html), [outToy]);

  const okOnly = await client.request('/manager/inventory?q=filterzz&status=ok');
  assert.deepEqual(ids(okOnly.html), [okBook]);

  const none = await client.request('/manager/inventory?q=nothing-like-this');
  assert.equal(ids(none.html).length, 0);
  assert.match(none.html, /No products match/);
  assert.match(none.html, /href="\/manager\/inventory"[^>]*>Clear filters</);

  // Unknown values are ignored instead of breaking the page.
  const odd = await client.request('/manager/inventory?status=banana&category=Nope');
  assert.equal(odd.status, 200);
});

test('restock adds the received quantity and says so (AC7)', async () => {
  const { client } = await managerClient();
  const id = makeProduct({ name: 'Restock Me', stock: 2 });
  const res = await restock(client, id, 10, { back: '?status=low' });
  assert.equal(res.status, 302);
  assert.equal(res.location, '/manager/inventory?status=low');
  assert.equal(stockOf(id), 12);

  const page = await client.request(res.location);
  assert.match(page.html, /Restocked Restock Me \(Red\): now 12 in stock\./);
});

test('a bad restock quantity shows an error and changes nothing (AC7)', async () => {
  const { client } = await managerClient();
  const id = makeProduct({ name: 'Bad Qty', stock: 4 });
  for (const quantity of ['', '0', '-3', '2.5', 'ten', '1001']) {
    const res = await restock(client, id, quantity);
    assert.equal(res.status, 302, `quantity "${quantity}"`);
    const page = await client.request(res.location);
    assert.match(page.html, /Enter a whole number from 1 to 1000\./, `quantity "${quantity}"`);
  }
  assert.equal(stockOf(id), 4);

  const missing = await restock(client, 999999, 5);
  const page = await client.request(missing.location);
  assert.match(page.html, /could not find that product/);
});

test('the back link after a restock can only stay on the inventory page', async () => {
  const { client } = await managerClient();
  const id = makeProduct({ stock: 1 });
  const res = await restock(client, id, 1, { back: '//evil.example/x' });
  assert.equal(res.location, '/manager/inventory');
});

test('a restock shows up for customers straight away (AC8)', async () => {
  const { client } = await managerClient();
  const id = makeProduct({ name: 'Back Soon', stock: 0 });
  const shopper = await customerClient();

  const before = await shopper.request(`/products/${id}`);
  assert.match(before.html, /Out of stock/);

  await restock(client, id, 3);
  const after = await shopper.request(`/products/${id}`);
  assert.match(after.html, /In stock \(3 left\)/);

  const add = await shopper.request('/cart/add', { method: 'POST', form: { productId: String(id), quantity: '1' } });
  assert.equal(add.status, 302);
  const cart = await shopper.request('/cart');
  assert.match(cart.html, /Back Soon/);
});

test('an order lowers the stock the manager sees (AC8)', async () => {
  const { client } = await managerClient();
  const id = makeProduct({ name: 'Popular Thing', stock: 7 });
  const shopper = await customerClient();
  await shopper.request('/cart/add', { method: 'POST', form: { productId: String(id), quantity: '3' } });
  const order = await shopper.request('/checkout', {
    method: 'POST',
    form: {
      fullName: 'Ada Lovelace', email: 'ada@example.com', street: '75 University Ave W', city: 'Waterloo',
      province: 'ON', postalCode: 'N2L 3C5', phone: '519-884-1970', shippingMethod: 'standard',
      cardNumber: '4242 4242 4242 4242', cardExpiry: '12/30', cardCvv: '987', cardName: 'Ada Lovelace',
    },
  });
  assert.equal(order.status, 302);
  assert.match(order.location, /^\/orders\/\d+$/);

  const row = rowFor((await client.request('/manager/inventory')).html, id);
  assert.match(row, />4</);
  assert.match(row, />Low</);
});

test('only managers see the Manager Panel link in the store header (AC9)', async () => {
  const { client } = await managerClient();
  assert.match((await client.request('/')).html, /href="\/manager"[^>]*>Manager Panel</);

  const shopper = await customerClient();
  assert.doesNotMatch((await shopper.request('/')).html, /Manager Panel/);
  const guest = createClient(server.base);
  assert.doesNotMatch((await guest.request('/')).html, /Manager Panel/);
});
