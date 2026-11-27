// Integration tests for manager order status (Sprint 3, REP-1 extension): the Manager Panel's
// Orders page, moving an order forward, and the customer's tracking timeline following along.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { startServer, createClient, validForm, db } = require('./helpers/server');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

let emailNumber = 0;
async function managerClient() {
  emailNumber += 1;
  const email = `ordersboss${emailNumber}@example.com`;
  db.prepare(
    `INSERT INTO users (first_name, last_name, email, password_hash, role) VALUES ('Store', 'Manager', ?, ?, 'manager')`,
  ).run(email, await bcrypt.hash('Manager#2026', 4));
  const client = createClient(server.base);
  await client.request('/login', { method: 'POST', form: { email, password: 'Manager#2026' } });
  return client;
}
async function customer() {
  emailNumber += 1;
  const email = `buyer${emailNumber}@example.com`;
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ email, firstName: 'Grace' }) });
  const { id } = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  return { client, userId: id, email };
}

// An order straight in the database (checkout itself is tested in checkout.test.js).
function makeOrder({ userId = null, status = 'Placed', fullName = 'Grace Hopper', email = 'grace@example.com' } = {}) {
  const productId = Number(
    db.prepare(`INSERT INTO products (name, category, price_cents, stock) VALUES ('Order Thing', 'Books', 1000, 5)`).run().lastInsertRowid,
  );
  const orderId = Number(
    db.prepare(
      `INSERT INTO orders (user_id, email, full_name, street, city, province, postal_code, phone, shipping_method,
                           subtotal_cents, shipping_cents, tax_cents, total_cents, card_brand, card_last4, status)
       VALUES (?, ?, ?, '1 Main St', 'Waterloo', 'ON', 'N2L 3C5', '5195550142', 'standard', 2000, 1000, 390, 3390, 'Visa', '4242', ?)`,
    ).run(userId, email, fullName, status).lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO order_items (order_id, product_id, product_label, price_cents, quantity) VALUES (?, ?, 'Order Thing', 1000, 2)`,
  ).run(orderId, productId);
  return orderId;
}
const statusOf = (id) => db.prepare('SELECT status FROM orders WHERE id = ?').get(id).status;
const update = (client, id, status) =>
  client.request(`/manager/orders/${id}/status`, { method: 'POST', form: { status } });
function rowFor(html, id) {
  const match = html.match(new RegExp(`<tr[^>]*data-order-id="${id}"[\\s\\S]*?</tr>`));
  assert.ok(match, `row for order ${id}`);
  return match[0];
}

test('only managers can open the Orders page or change a status', async () => {
  const id = makeOrder();
  const guest = createClient(server.base);
  const guestPage = await guest.request('/manager/orders');
  assert.equal(guestPage.status, 302);
  assert.match(guestPage.location, /^\/account\?next=/);

  const { client } = await customer();
  assert.equal((await client.request('/manager/orders')).status, 403);
  assert.equal((await update(client, id, 'Shipped')).status, 403);
  assert.equal(statusOf(id), 'Placed');
});

test('the Orders page lists every order with customer, items, total and status', async () => {
  const manager = await managerClient();
  const { userId } = await customer();
  const accountOrder = makeOrder({ userId, fullName: 'Grace Hopper', email: 'grace@example.com' });
  const guestOrder = makeOrder({ fullName: 'Guest Person', email: 'guest@example.com', status: 'Shipped' });

  const res = await manager.request('/manager/orders');
  assert.equal(res.status, 200);
  assert.match(res.html, /<h1[^>]*>Orders<\/h1>/);
  assert.match(res.html, /aria-current="page"[^>]*>Orders</);

  const row = rowFor(res.html, accountOrder);
  assert.match(row, new RegExp(`G20-${accountOrder}`));
  assert.match(row, /Grace Hopper/);
  assert.match(row, /grace@example\.com/);
  assert.match(row, />2</);
  assert.match(row, /\$33\.90/);
  assert.match(row, />Placed</);

  const guestRow = rowFor(res.html, guestOrder);
  assert.match(guestRow, /Guest/);
  assert.match(guestRow, />Shipped</);

  // Newest first.
  assert.ok(res.html.indexOf(`data-order-id="${guestOrder}"`) < res.html.indexOf(`data-order-id="${accountOrder}"`));
});

test('the status filter shows only orders in that status', async () => {
  const manager = await managerClient();
  const shipped = makeOrder({ status: 'Out for Delivery' });
  const placed = makeOrder({ status: 'Placed' });
  const res = await manager.request('/manager/orders?status=Out%20for%20Delivery');
  assert.match(res.html, new RegExp(`data-order-id="${shipped}"`));
  assert.doesNotMatch(res.html, new RegExp(`data-order-id="${placed}"`));

  db.prepare("UPDATE orders SET status = 'Delivered' WHERE status = 'Out for Delivery'").run();
  const empty = await manager.request('/manager/orders?status=Out%20for%20Delivery');
  assert.match(empty.html, /No orders/);
});

test('a manager moves an order forward and the customer sees it on their timeline', async () => {
  const manager = await managerClient();
  const { client, userId } = await customer();
  const id = makeOrder({ userId });

  const res = await update(manager, id, 'Processing');
  assert.equal(res.status, 302);
  assert.equal(res.location, '/manager/orders');
  assert.equal(statusOf(id), 'Processing');
  const page = await manager.request('/manager/orders');
  assert.match(page.html, new RegExp(`Order G20-${id} is now Processing\\.`));

  const tracking = await client.request(`/orders/${id}`);
  assert.match(tracking.html, /aria-current="step"[\s\S]*?Processing/);
  const mine = await client.request('/orders');
  assert.match(rowFor(mine.html, id), />Processing</);
});

test('skipping ahead records every step in between, so the timeline has dates', async () => {
  const manager = await managerClient();
  const id = makeOrder();
  await update(manager, id, 'Out for Delivery');
  assert.equal(statusOf(id), 'Out for Delivery');
  const steps = db.prepare('SELECT status FROM order_status_history WHERE order_id = ? ORDER BY id').all(id).map((r) => r.status);
  assert.deepEqual(steps, ['Processing', 'Shipped', 'Out for Delivery']);
});

test('an order cannot move backwards or to an unknown status', async () => {
  const manager = await managerClient();
  const id = makeOrder({ status: 'Shipped' });
  for (const status of ['Placed', 'Processing', 'Shipped', 'Lost', '']) {
    const res = await update(manager, id, status);
    assert.equal(res.status, 302);
    const page = await manager.request('/manager/orders');
    assert.match(page.html, /can only move forward/, `status "${status}"`);
  }
  assert.equal(statusOf(id), 'Shipped');

  const missing = await update(manager, 999999, 'Shipped');
  assert.match((await manager.request(missing.location)).html, /could not find that order/);
});

test('the status menu only offers later statuses, and a delivered order has none', async () => {
  const manager = await managerClient();
  const shipped = makeOrder({ status: 'Shipped' });
  const delivered = makeOrder({ status: 'Delivered' });
  const html = (await manager.request('/manager/orders')).html;

  const row = rowFor(html, shipped);
  assert.match(row, /<option value="Out for Delivery"/);
  assert.match(row, /<option value="Delivered"/);
  assert.doesNotMatch(row, /<option value="Processing"/);

  const doneRow = rowFor(html, delivered);
  assert.doesNotMatch(doneRow, /<select/);
  assert.match(doneRow, /Complete/);
});
