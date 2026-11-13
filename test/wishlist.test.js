// Integration tests for UI-5 Wishlist: save, view (S9), remove, sold-out products, guests,
// and "Add all to cart". The real app runs on a free port against an in-memory database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createClient, validForm, db } = require('./helpers/server');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

let productNumber = 0;
function makeProduct({ stock = 10 } = {}) {
  productNumber += 1;
  return Number(
    db.prepare(
      `INSERT INTO products (name, category, price_cents, colour, size, stock)
       VALUES (?, 'Toys', 1500, 'Red', NULL, ?)`,
    ).run(`Wish Product ${productNumber}`, stock).lastInsertRowid,
  );
}

let emailNumber = 0;
async function loggedInClient() {
  emailNumber += 1;
  const client = createClient(server.base);
  const res = await client.request('/register', {
    method: 'POST', form: validForm({ email: `wish${emailNumber}@example.com` }),
  });
  assert.equal(res.status, 302);
  return client;
}
const save = (client, productId) =>
  client.request('/wishlist/add', { method: 'POST', form: { productId: String(productId) } });
const page = async (client) => (await client.request('/wishlist')).html;
const savedCount = (productId) =>
  db.prepare('SELECT COUNT(*) AS n FROM wishlist_items WHERE product_id = ?').get(productId).n;

test('a customer can save a product and see it on the wishlist page (AC1, AC2)', async () => {
  const client = await loggedInClient();
  const id = makeProduct();
  const res = await save(client, id);
  assert.equal(res.status, 302);
  assert.equal(res.location, `/products/${id}`);

  const product = await client.request(`/products/${id}`);
  assert.match(product.html, /Saved Wish Product \d+ \(Red\) to your wishlist\./);
  assert.match(product.html, /Saved to your wishlist/);

  const html = await page(client);
  assert.match(html, /My Wishlist \(1 item\)/);
  assert.match(html, new RegExp(`href="/products/${id}"`));
  assert.match(html, /\$15\.00/);
  assert.match(html, /In stock/);
  assert.match(html, /Added [A-Z][a-z]{2} \d{1,2}, \d{4}/);
});

test('saving the same product twice keeps one entry', async () => {
  const client = await loggedInClient();
  const id = makeProduct();
  await save(client, id);
  await save(client, id);
  assert.equal(savedCount(id), 1);
  assert.match(await page(client), /My Wishlist \(1 item\)/);
});

test('a customer can remove a product, from S9 and from the product page (AC3)', async () => {
  const client = await loggedInClient();
  const a = makeProduct();
  const b = makeProduct();
  await save(client, a);
  await save(client, b);

  const res = await client.request('/wishlist/remove', { method: 'POST', form: { productId: String(a) } });
  assert.equal(res.location, '/wishlist');
  const html = await page(client);
  assert.match(html, /Removed Wish Product \d+ \(Red\) from your wishlist\./);
  assert.doesNotMatch(html, new RegExp(`href="/products/${a}"`));

  const fromProduct = await client.request('/wishlist/remove', {
    method: 'POST', form: { productId: String(b), from: 'product' },
  });
  assert.equal(fromProduct.location, `/products/${b}`);
  assert.match(await page(client), /Your wishlist is empty\./);
});

test('the wishlist persists after logging out and back in (AC4)', async () => {
  emailNumber += 1;
  const email = `wish${emailNumber}@example.com`;
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ email }) });
  const id = makeProduct();
  await save(client, id);
  await client.request('/logout', { method: 'POST' });

  const again = createClient(server.base);
  await again.request('/login', { method: 'POST', form: { email, password: 'Secret#123' } });
  assert.match(await page(again), new RegExp(`href="/products/${id}"`));
});

test('a product that sells out stays on the wishlist marked Out of stock (AC5)', async () => {
  const client = await loggedInClient();
  const id = makeProduct({ stock: 3 });
  await save(client, id);
  db.prepare('UPDATE products SET stock = 0 WHERE id = ?').run(id);
  const html = await page(client);
  assert.match(html, /Out of stock/);
  assert.match(html, /disabled>Out of stock<\/button>/);
});

test('each customer sees only their own wishlist', async () => {
  const alice = await loggedInClient();
  const bob = await loggedInClient();
  const id = makeProduct();
  await save(alice, id);
  assert.match(await page(bob), /Your wishlist is empty\./);
});

test('a guest is asked to log in to view or save a wishlist', async () => {
  const guest = createClient(server.base);
  const view = await guest.request('/wishlist');
  assert.equal(view.status, 302);
  assert.equal(view.location, '/account');
  const add = await save(guest, makeProduct());
  assert.equal(add.location, '/account');
  assert.match((await guest.request('/account')).html, /Please log in to use your wishlist\./);
});

test('a bad product id saves nothing and shows a message', async () => {
  const client = await loggedInClient();
  const res = await client.request('/wishlist/add', { method: 'POST', form: { productId: 'abc' } });
  assert.equal(res.location, '/products');
  assert.match((await client.request('/products')).html, /Sorry, we could not find that product\./);
});

test('Add all to cart adds the in-stock products and leaves sold-out ones', async () => {
  const client = await loggedInClient();
  const inStock = makeProduct();
  const soldOut = makeProduct({ stock: 0 });
  await save(client, inStock);
  await save(client, soldOut);

  const res = await client.request('/wishlist/add-all', { method: 'POST' });
  assert.equal(res.location, '/cart');
  const cart = (await client.request('/cart')).html;
  assert.match(cart, /Added 1 wishlist item to your cart\./);
  assert.match(cart, /Your Cart \(1 item\)/);
  // The wishlist itself is unchanged.
  assert.match(await page(client), /My Wishlist \(2 items\)/);
});
