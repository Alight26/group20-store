// Tests for the database skeleton (UI-6.1): schema rules and the seed data.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('../db');
const {
  seed, MANAGER_EMAIL, MANAGER_PASSWORD, CUSTOMER_EMAIL, CUSTOMER_PASSWORD, CATEGORIES,
} = require('../db/seed');

test('seed fills products in all 7 categories, including out-of-stock ones', async () => {
  await seed(db);
  const rows = db.prepare('SELECT category, COUNT(*) AS n FROM products GROUP BY category').all();
  assert.deepEqual(rows.map((r) => r.category).sort(), [...CATEGORIES].sort());
  for (const row of rows) assert.ok(row.n >= 3, `${row.category} has at least 3 products`);
  const outOfStock = db.prepare('SELECT COUNT(*) AS n FROM products WHERE stock = 0').get().n;
  assert.ok(outOfStock >= 2, 'at least two out-of-stock products for UI-1');
});

test('seed is safe to run twice (no duplicates)', async () => {
  await seed(db);
  const products = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  await seed(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM products').get().n, products);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, users);
});

test('seed creates one manager whose documented password works', async () => {
  await seed(db);
  const managers = db.prepare("SELECT * FROM users WHERE role = 'manager'").all();
  assert.equal(managers.length, 1);
  assert.equal(managers[0].email, MANAGER_EMAIL);
  assert.equal(await bcrypt.compare(MANAGER_PASSWORD, managers[0].password_hash), true);
});

test('seed creates one test customer whose documented password works', async () => {
  await seed(db);
  const customers = db.prepare('SELECT * FROM users WHERE email = ?').all(CUSTOMER_EMAIL);
  assert.equal(customers.length, 1);
  assert.equal(customers[0].role, 'customer');
  assert.equal(await bcrypt.compare(CUSTOMER_PASSWORD, customers[0].password_hash), true);
});

test('products reject an unknown category, negative price and negative stock', () => {
  const insert = db.prepare(
    'INSERT INTO products (name, category, price_cents, stock) VALUES (?, ?, ?, ?)',
  );
  assert.throws(() => insert.run('X', 'Garden', 100, 1), /CHECK constraint/);
  assert.throws(() => insert.run('X', 'Books', -1, 1), /CHECK constraint/);
  assert.throws(() => insert.run('X', 'Books', 100, -1), /CHECK constraint/);
  assert.doesNotThrow(() => insert.run('Free sticker', 'Books', 0, 0));
});

test('users reject a duplicate email and an unknown role', () => {
  const insert = db.prepare(
    'INSERT INTO users (first_name, last_name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
  );
  insert.run('A', 'B', 'same@example.com', 'hash', 'customer');
  assert.throws(() => insert.run('C', 'D', 'same@example.com', 'hash', 'customer'), /UNIQUE/);
  assert.throws(() => insert.run('C', 'D', 'other@example.com', 'hash', 'admin'), /CHECK constraint/);
});
