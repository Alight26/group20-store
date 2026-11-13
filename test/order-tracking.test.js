// Tests for REP-1 Order Tracking: My Orders, the S6 status timeline and estimated delivery,
// moving an order through its statuses, and that customers only ever see their own orders.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { startServer, createClient, validForm, db } = require('./helpers/server');
const { setStatus, STATUSES } = require('../lib/orders');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

let n = 0;
function makeProduct() {
  n += 1;
  return Number(
    db.prepare(
      `INSERT INTO products (name, category, price_cents, colour, size, stock)
       VALUES (?, 'Sports', 2500, 'Green', NULL, 50)`,
    ).run(`Track Product ${n}`).lastInsertRowid,
  );
}
async function customer() {
  n += 1;
  const client = createClient(server.base);
  const res = await client.request('/register', { method: 'POST', form: validForm({ email: `track${n}@example.com` }) });
  assert.equal(res.status, 302);
  return client;
}
const orderForm = (overrides = {}) => ({
  fullName: 'Ada Lovelace', email: 'ada@example.com', street: '75 University Ave W', city: 'Waterloo',
  province: 'ON', postalCode: 'N2L 3C5', phone: '519-884-1970', shippingMethod: 'standard',
  cardNumber: '4242 4242 4242 4242', cardExpiry: '12/30', cardCvv: '987', cardName: 'Ada Lovelace',
  ...overrides,
});
async function placeOrder(client, overrides) {
  await client.request('/cart/add', { method: 'POST', form: { productId: String(makeProduct()), quantity: '2' } });
  const res = await client.request('/checkout', { method: 'POST', form: orderForm(overrides) });
  assert.equal(res.status, 302);
  const id = Number(res.location.match(/^\/orders\/(\d+)$/)[1]);
  await client.request(`/orders/${id}`); // see the confirmation once, like a customer would
  return id;
}

test('My Orders lists the customer\'s orders, newest first, with status and total (AC1)', async () => {
  const client = await customer();
  const first = await placeOrder(client);
  const second = await placeOrder(client);
  const page = await client.request('/orders');
  assert.equal(page.status, 200);
  const rows = [...page.html.matchAll(/data-order-id="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(rows, [second, first]);
  assert.match(page.html, new RegExp(`#G20-${first}`));
  // 2 x $25.00 + $10 Standard shipping = $60.00, plus 13% HST = $67.80.
  assert.match(page.html, /\$67\.80/);
});

test('the order page shows every status step, marks the ones reached, and an estimated delivery (AC2)', async () => {
  const client = await customer();
  const id = await placeOrder(client);
  let page = (await client.request(`/orders/${id}`)).html;
  assert.equal((page.match(/class="status-step done"/g) || []).length, 1);
  assert.match(page, /aria-current="step"[^>]*>[\s\S]*?Placed/);
  assert.match(page, /Estimated delivery: [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  for (const status of STATUSES) assert.match(page, new RegExp(`>${status}<`));

  assert.equal(setStatus(id, 'Shipped'), null);
  page = (await client.request(`/orders/${id}`)).html;
  assert.equal((page.match(/class="status-step done"/g) || []).length, 3);
  assert.match(page, /Order Status: Shipped/);

  setStatus(id, 'Delivered');
  page = (await client.request(`/orders/${id}`)).html;
  assert.equal((page.match(/class="status-step done"/g) || []).length, 5);
  assert.match(page, /Delivered on /);
  assert.match((await client.request('/orders')).html, /status-delivered">Delivered/);
});

test('the status is always up to date on My Orders and the order page (AC2)', async () => {
  const client = await customer();
  const id = await placeOrder(client);
  setStatus(id, 'Processing');
  assert.match((await client.request('/orders')).html, new RegExp(`data-order-id="${id}"[\\s\\S]*?>Processing<`));
});

test('a customer cannot see another customer\'s orders (AC3)', async () => {
  const alice = await customer();
  const bob = await customer();
  const aliceOrder = await placeOrder(alice);
  assert.doesNotMatch((await bob.request('/orders')).html, new RegExp(`data-order-id="${aliceOrder}"`));
  assert.equal((await bob.request(`/orders/${aliceOrder}`)).status, 404);
  assert.match((await bob.request('/orders')).html, /You have no orders yet\./);
});

test('a guest is asked to log in to see My Orders', async () => {
  const guest = createClient(server.base);
  const res = await guest.request('/orders');
  assert.equal(res.status, 302);
  assert.equal(res.location, '/account?next=/orders');
});

test('a logged-in customer has a My Orders link in the header and View all orders on an order', async () => {
  const client = await customer();
  const id = await placeOrder(client);
  const page = (await client.request(`/orders/${id}`)).html;
  assert.match(page, /<a class="nav-link active" href="\/orders" aria-current="page">My Orders<\/a>/);
  assert.match(page, /href="\/orders" class="btn btn-outline-dark">View all orders/);
});

test('setStatus refuses an unknown status or order', () => {
  assert.match(setStatus(1, 'Lost'), /Unknown status "Lost"/);
  assert.match(setStatus(999999, 'Shipped'), /There is no order 999999/);
});

test('npm run order-status moves an order, and explains a mistake', () => {
  const dbPath = path.join(require('node:os').tmpdir(), `g20-status-${process.pid}-${Date.now()}.db`);
  const run = (...args) => {
    try {
      const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/set-order-status.js', ...args], {
        env: { ...process.env, DB_PATH: dbPath }, cwd: path.join(__dirname, '..'), encoding: 'utf8', stdio: 'pipe',
      });
      return { ok: true, out };
    } catch (err) {
      return { ok: false, out: err.stderr };
    }
  };
  // The first run creates the tables in the new file; there is no order 1 yet.
  assert.match(run('G20-1', 'Shipped').out, /There is no order 1/);

  const { DatabaseSync } = require('node:sqlite');
  const file = new DatabaseSync(dbPath);
  file.exec(`INSERT INTO orders (email, full_name, street, city, province, postal_code, phone, shipping_method,
               subtotal_cents, shipping_cents, tax_cents, total_cents, card_brand, card_last4)
             VALUES ('a@b.co', 'A B', '1 St', 'Waterloo', 'ON', 'N2L 3C5', '5198841970', 'standard',
               1000, 1000, 260, 2260, 'Visa', '4242')`);

  const done = run('G20-1', 'Out', 'for', 'Delivery');
  assert.equal(done.ok, true);
  assert.match(done.out, /Order G20-1 is now "Out for Delivery"\./);
  assert.equal(file.prepare('SELECT status FROM orders WHERE id = 1').get().status, 'Out for Delivery');

  assert.match(run('1', 'Lost').out, /Unknown status "Lost"/);
  assert.match(run().out, /Usage: npm run order-status/);
  file.close();
  require('node:fs').rmSync(dbPath, { force: true });
});
