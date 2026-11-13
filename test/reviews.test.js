// Tests for REP-3 Product Reviews: reading reviews, writing one, the rules for a valid review,
// the average rating (product page and product cards), and who may write a review.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createClient, validForm, db } = require('./helpers/server');
const { validateReview } = require('../lib/reviews');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

// Each test gets its own product name, so reviews in one test never affect another.
let productNumber = 0;
function makeProduct({ name, colour = 'Blue' } = {}) {
  productNumber += 1;
  return Number(
    db.prepare(
      `INSERT INTO products (name, category, price_cents, colour, size, stock)
       VALUES (?, 'Books', 2000, ?, NULL, 5)`,
    ).run(name || `Review Product ${productNumber}`, colour).lastInsertRowid,
  );
}

let emailNumber = 0;
async function loggedInClient(firstName = 'Ada', lastName = 'Lovelace') {
  emailNumber += 1;
  const client = createClient(server.base);
  const res = await client.request('/register', {
    method: 'POST', form: validForm({ email: `review${emailNumber}@example.com`, firstName, lastName }),
  });
  assert.equal(res.status, 302);
  return client;
}
const submit = (client, productId, form) =>
  client.request(`/products/${productId}/reviews`, { method: 'POST', form });
const reviewCount = (productId) =>
  db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE product_id = ?').get(productId).n;

// ---------- The rules (unit tests) ----------

test('validateReview: a rating 1-5 and 10-1000 characters of text are required', () => {
  assert.deepEqual(validateReview({ rating: '4', body: '  Great book, would buy again.  ' }), {
    values: { rating: 4, body: 'Great book, would buy again.' }, errors: {},
  });
  for (const rating of ['', '0', '6', '4.5', 'abc', undefined]) {
    assert.ok(validateReview({ rating, body: 'Long enough text' }).errors.rating, `rating ${rating}`);
  }
  assert.match(validateReview({ rating: '3', body: '' }).errors.body, /write a few words/);
  assert.match(validateReview({ rating: '3', body: 'Too short' }).errors.body, /at least 10/);
  assert.match(validateReview({ rating: '3', body: 'x'.repeat(1001) }).errors.body, /under 1000/);
  // A repeated field arrives as an array: treated as blank, never a crash.
  assert.ok(validateReview({ rating: ['5', '1'], body: ['a', 'b'] }).errors.rating);
});

// ---------- Reading and writing (integration) ----------

test('a product with no reviews says so, and a guest is asked to log in to write one', async () => {
  const id = makeProduct();
  const page = await createClient(server.base).request(`/products/${id}`);
  assert.match(page.html, /No reviews yet\. Be the first to review this product\./);
  assert.match(page.html, /<a href="\/account">Log in<\/a> to write a review\./);
  assert.doesNotMatch(page.html, /Submit review/);
});

test('a logged-in customer can write a review; it is published with the stars, name and date (AC1, AC3)', async () => {
  const client = await loggedInClient('Grace', 'Hopper');
  const id = makeProduct();
  const res = await submit(client, id, { rating: '4', body: 'Clear writing and great examples.' });
  assert.equal(res.status, 302);
  assert.equal(res.location, `/products/${id}#reviews`);

  const page = await client.request(`/products/${id}`);
  assert.match(page.html, /Thanks! Your review has been published\./);
  assert.match(page.html, /Clear writing and great examples\./);
  assert.match(page.html, /Grace H\./);
  assert.match(page.html, /aria-label="4 out of 5 stars"/);
  assert.match(page.html, /You have reviewed this product\./);
});

test('an invalid review shows clear errors, keeps what was typed and saves nothing (AC2)', async () => {
  const client = await loggedInClient();
  const id = makeProduct();
  const res = await submit(client, id, { body: 'Too short' });
  assert.equal(res.status, 400);
  assert.match(res.html, /Please choose a rating from 1 to 5 stars\./);
  assert.match(res.html, /Please write at least 10 characters\./);
  assert.match(res.html, /aria-describedby="review-body-error"/);
  assert.match(res.html, />Too short<\/textarea>/);
  assert.equal(reviewCount(id), 0);
});

test('review text is shown as text, never as HTML', async () => {
  const client = await loggedInClient();
  const id = makeProduct();
  await submit(client, id, { rating: '5', body: '<script>alert(1)</script> nice' });
  const page = await client.request(`/products/${id}`);
  assert.doesNotMatch(page.html, /<script>alert\(1\)<\/script>/);
  assert.match(page.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; nice/);
});

test('the average rating updates when a review is published (AC4)', async () => {
  const id = makeProduct();
  await submit(await loggedInClient(), id, { rating: '5', body: 'Excellent, loved it.' });
  let page = await createClient(server.base).request(`/products/${id}`);
  assert.match(page.html, /5 \(1 review\)/);

  await submit(await loggedInClient(), id, { rating: '4', body: 'Very good overall.' });
  page = await createClient(server.base).request(`/products/${id}`);
  assert.match(page.html, /4\.5 \(2 reviews\)/);
  assert.match(page.html, /4\.5 out of 5/);
});

test('reviews are shared by every colour of a product, and a customer reviews it once', async () => {
  const name = `Shared Tee ${Date.now()}`;
  const blue = makeProduct({ name, colour: 'Blue' });
  const black = makeProduct({ name, colour: 'Black' });
  const client = await loggedInClient();
  await submit(client, blue, { rating: '3', body: 'Fits fine, colour fades.' });

  const blackPage = await client.request(`/products/${black}`);
  assert.match(blackPage.html, /Fits fine, colour fades\./);
  assert.match(blackPage.html, /You have reviewed this product\./);

  const again = await submit(client, black, { rating: '5', body: 'Second try at reviewing.' });
  assert.equal(again.location, `/products/${black}#reviews`);
  assert.match((await client.request(`/products/${black}`)).html, /You have already reviewed this product\./);
  assert.equal(reviewCount(blue) + reviewCount(black), 1);
});

test('a guest cannot post a review, and a bad product id is a 404', async () => {
  const id = makeProduct();
  const guest = createClient(server.base);
  const res = await submit(guest, id, { rating: '5', body: 'Guest trying to post.' });
  assert.equal(res.location, '/account');
  assert.match((await guest.request('/account')).html, /Please log in to write a review\./);
  assert.equal(reviewCount(id), 0);

  const client = await loggedInClient();
  assert.equal((await submit(client, 999999, { rating: '5', body: 'No such product.' })).status, 404);
});

test('product cards on the listing show the average rating and count', async () => {
  const name = `Rated Book ${Date.now()}`;
  const id = makeProduct({ name });
  await submit(await loggedInClient(), id, { rating: '4', body: 'Solid read for the price.' });
  const listing = await createClient(server.base).request(`/products?q=${encodeURIComponent(name)}`);
  const card = listing.html.match(new RegExp(`<article[^>]*data-product-id="${id}"[\\s\\S]*?</article>`))[0];
  assert.match(card, /aria-label="4 out of 5 stars"/);
  assert.match(card, /\(1\)/);
});
