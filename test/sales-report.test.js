// Integration tests for REP-2 Sales Report (S10): manager-only access, date ranges (presets and
// custom), the metrics and that they add up, the empty-range message, and the CSV export.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { startServer, createClient, validForm, db } = require('./helpers/server');
const { toDbTime, localDay } = require('../lib/sales');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

let emailNumber = 0;
async function managerClient() {
  emailNumber += 1;
  const email = `salesboss${emailNumber}@example.com`;
  db.prepare(
    `INSERT INTO users (first_name, last_name, email, password_hash, role) VALUES ('Store', 'Manager', ?, ?, 'manager')`,
  ).run(email, await bcrypt.hash('Manager#2026', 4));
  const client = createClient(server.base);
  const res = await client.request('/login', { method: 'POST', form: { email, password: 'Manager#2026' } });
  return { client, loginRes: res };
}

function makeProduct(name, category) {
  return Number(
    db.prepare(`INSERT INTO products (name, category, price_cents, stock) VALUES (?, ?, 1000, 50)`).run(name, category).lastInsertRowid,
  );
}

// An order placed at a given local time, with lines [{ productId, label, priceCents, quantity }].
// Shipping and tax are added on top so the tests prove they are NOT counted as revenue.
function makeOrder(placedAt, lines) {
  const subtotal = lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
  const orderId = Number(
    db.prepare(
      `INSERT INTO orders (email, full_name, street, city, province, postal_code, phone, shipping_method,
                           subtotal_cents, shipping_cents, tax_cents, total_cents, card_brand, card_last4, created_at)
       VALUES ('a@b.co', 'A B', '1 St', 'Waterloo', 'ON', 'N2L 3C5', '5195550142', 'standard', ?, 1000, 500, ?, 'Visa', '4242', ?)`,
    ).run(subtotal, subtotal + 1500, toDbTime(placedAt)).lastInsertRowid,
  );
  const insert = db.prepare(
    'INSERT INTO order_items (order_id, product_id, product_label, price_cents, quantity) VALUES (?, ?, ?, ?, ?)',
  );
  for (const line of lines) insert.run(orderId, line.productId, line.label, line.priceCents, line.quantity);
  return orderId;
}

// Fixed days far in the past so other tests' orders never land in these ranges.
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0);
const lamp = makeProduct('Report Lamp', 'Home & Kitchen');
const book = makeProduct('Report Book', 'Books');
const ball = makeProduct('Report Ball', 'Sports');
makeOrder(at(2020, 3, 10), [
  { productId: lamp, label: 'Report Lamp (White)', priceCents: 3000, quantity: 2 },
  { productId: book, label: 'Report Book', priceCents: 1500, quantity: 1 },
]);
makeOrder(at(2020, 3, 12, 23), [{ productId: book, label: 'Report Book', priceCents: 1500, quantity: 4 }]);
makeOrder(at(2020, 3, 15, 0), [{ productId: ball, label: 'Report Ball', priceCents: 2000, quantity: 1 }]);
makeOrder(at(2020, 3, 16, 9), [{ productId: ball, label: 'Report Ball', priceCents: 2000, quantity: 9 }]); // outside 10-15

const report = (client, query) => client.request(`/manager/reports?${new URLSearchParams(query)}`);
function tileValue(html, label) {
  const match = html.match(new RegExp(`${label}</p>\\s*<p class="stat-value">([^<]+)<`));
  assert.ok(match, `tile ${label}`);
  return match[1].trim();
}

test('only managers can open the sales report (AC: unauthorized users)', async () => {
  const guest = createClient(server.base);
  const res = await guest.request('/manager/reports');
  assert.equal(res.status, 302);
  assert.match(res.location, /^\/account\?next=/);

  const shopper = createClient(server.base);
  await shopper.request('/register', { method: 'POST', form: validForm({ email: 'nosales@example.com' }) });
  assert.equal((await shopper.request('/manager/reports')).status, 403);
  assert.equal((await shopper.request('/manager/reports.csv')).status, 403);
});

test('the Manager Panel opens on Sales Reports after log-in', async () => {
  const { client, loginRes } = await managerClient();
  assert.equal(loginRes.location, '/manager');
  const panel = await client.request('/manager');
  assert.equal(panel.location, '/manager/reports');
  const page = await client.request('/manager/reports');
  assert.equal(page.status, 200);
  assert.match(page.html, /<h1[^>]*>Sales Reports<\/h1>/);
  assert.match(page.html, /aria-current="page"[^>]*>Sales Reports</);
});

test('a custom range shows orders, revenue, units and average, counting whole days', async () => {
  const { client } = await managerClient();
  const res = await report(client, { range: 'custom', from: '2020-03-10', to: '2020-03-15' });
  assert.equal(res.status, 200);
  // Orders on the 10th, 12th (11 pm) and 15th (just after midnight); the 16th is outside.
  assert.equal(tileValue(res.html, 'Orders'), '3');
  // Revenue = products only: 60 + 15 + 60 + 20 = 155 (shipping and tax are not revenue).
  assert.equal(tileValue(res.html, 'Revenue'), '$155.00');
  assert.equal(tileValue(res.html, 'Units sold'), '8');
  assert.equal(tileValue(res.html, 'Average order'), '$51.67');
  assert.match(res.html, /Mar 10, 2020 to Mar 15, 2020/);
});

test('top products and sales by category add up to the revenue', async () => {
  const { client } = await managerClient();
  const { html } = await report(client, { range: 'custom', from: '2020-03-10', to: '2020-03-15' });

  const top = html.match(/<table[^>]*top-products[\s\S]*?<\/table>/)[0];
  const rows = [...top.matchAll(/<tr data-product="([^"]+)">\s*<td>[^<]*<\/td>\s*<td[^>]*>(\d+)<\/td>\s*<td[^>]*>([^<]+)<\/td>/g)]
    .map((m) => [m[1], Number(m[2]), m[3]]);
  // Most units first.
  assert.deepEqual(rows, [
    ['Report Book', 5, '$75.00'],
    ['Report Lamp', 2, '$60.00'],
    ['Report Ball', 1, '$20.00'],
  ]);

  const categories = [...html.matchAll(/data-category="([^"]+)"[\s\S]*?class="category-revenue">([^<]+)</g)]
    .map((m) => [m[1], m[2]]);
  assert.deepEqual(categories, [
    ['Books', '$75.00 (48%)'],
    ['Home &amp; Kitchen', '$60.00 (39%)'], // HTML-escaped in the page
    ['Sports', '$20.00 (13%)'],
  ]);
});

test('presets: today, last 7 days and last 30 days', async () => {
  const { client } = await managerClient();
  const now = new Date();
  const daysAgo = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return d; };
  const product = makeProduct('Preset Thing', 'Toys');
  const line = (q) => [{ productId: product, label: 'Preset Thing', priceCents: 100, quantity: q }];
  makeOrder(daysAgo(0), line(1));
  makeOrder(daysAgo(6), line(10));
  makeOrder(daysAgo(29), line(100));
  makeOrder(daysAgo(30), line(1000));

  const units = async (range) => Number(tileValue((await report(client, { range })).html, 'Units sold'));
  assert.equal(await units('today'), 1);
  assert.equal(await units('7'), 11);
  assert.equal(await units('30'), 111);
  // No range given = last 30 days.
  assert.equal(Number(tileValue((await client.request('/manager/reports')).html, 'Units sold')), 111);
});

test('dates typed into From and To count even if the menu still says a preset', async () => {
  const { client } = await managerClient();
  const res = await report(client, { range: '30', from: '2020-03-10', to: '2020-03-15' });
  assert.match(res.html, /Mar 10, 2020 to Mar 15, 2020/);
  assert.match(res.html, /<option value="custom" selected>/);
  // The preset's own dates (what the fields show) keep the preset.
  const preset = await report(client, { range: '7' });
  const from = preset.html.match(/name="from" value="([^"]+)"/)[1];
  const to = preset.html.match(/name="to" value="([^"]+)"/)[1];
  const again = await report(client, { range: '7', from, to });
  assert.match(again.html, /<option value="7" selected>/);
});

test('an empty range says so clearly', async () => {
  const { client } = await managerClient();
  const res = await report(client, { range: 'custom', from: '2019-01-01', to: '2019-01-31' });
  assert.equal(res.status, 200);
  assert.match(res.html, /No sales between Jan 1, 2019 and Jan 31, 2019\./);
  assert.equal(tileValue(res.html, 'Orders'), '0');
  assert.equal(tileValue(res.html, 'Average order'), '-');
});

test('bad custom dates show an error and fall back to the last 30 days', async () => {
  const { client } = await managerClient();
  const cases = [
    [{ range: 'custom', from: '2020-02-30', to: '2020-03-01' }, /Enter real dates/],
    [{ range: 'custom', from: 'soon', to: '' }, /Enter real dates/],
    [{ range: 'custom', from: '2020-03-15', to: '2020-03-10' }, /The start date must be on or before the end date\./],
  ];
  for (const [query, message] of cases) {
    const res = await report(client, query);
    assert.equal(res.status, 200);
    assert.match(res.html, message);
    assert.match(res.html, /Last 30 days/);
  }
  // An unknown preset is just ignored.
  assert.equal((await report(client, { range: 'forever' })).status, 200);
});

test('low-stock alerts list products with 5 or fewer and link to Inventory', async () => {
  const { client } = await managerClient();
  db.prepare(`INSERT INTO products (name, category, price_cents, colour, stock) VALUES ('Nearly Gone', 'Toys', 100, 'Red', 2)`).run();
  const { html } = await report(client, {});
  assert.match(html, /Nearly Gone \(Red\): 2 left/);
  assert.match(html, /href="\/manager\/inventory">Go to Inventory/);
});

test('Export CSV downloads the same numbers for the same range', async () => {
  const { client } = await managerClient();
  const res = await client.request('/manager/reports.csv?range=custom&from=2020-03-10&to=2020-03-15');
  assert.equal(res.status, 200);
  const lines = res.html.trim().split('\n');
  assert.equal(lines[0], 'Group 20 Store sales report,2020-03-10 to 2020-03-15');
  assert.ok(lines.includes('Orders,3'));
  assert.ok(lines.includes('Revenue,155.00'));
  assert.ok(lines.includes('Units sold,8'));
  assert.ok(lines.includes('Report Book,5,75.00'));
  assert.ok(lines.includes('Books,75.00'));
});

test('localDay turns a local date into the start of that day', () => {
  const day = localDay('2020-03-10');
  assert.equal(day.getFullYear(), 2020);
  assert.equal(day.getMonth(), 2);
  assert.equal(day.getDate(), 10);
  assert.equal(day.getHours(), 0);
  assert.equal(localDay('2020-02-30'), null);
});

test('the report bars do not restyle the store category menu (both were once called category-bar)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
  // The store's category menu (.category-bar) must never get a height or background of its own.
  assert.doesNotMatch(css, /^\.category-bar\s*\{[^}]*\b(height|background)\b/m);
  assert.match(css, /^\.category-meter \{/m);
});
