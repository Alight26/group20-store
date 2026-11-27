// Integration tests for the Sprint 3 rating filter (UI-4 extension): "N stars & up" in the Filters
// sidebar, using the average rating of every colour/size with the same name (as the cards show it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createClient, db } = require('./helpers/server');
const catalog = require('../lib/catalog');

let server;
let browser;
test.before(async () => {
  server = await startServer();
  browser = createClient(server.base);
});
test.after(async () => { await server.close(); });

const reviewer = Number(
  db.prepare(`INSERT INTO users (first_name, last_name, email, password_hash) VALUES ('R', 'V', 'rv@example.com', 'x')`).run().lastInsertRowid,
);
const reviewer2 = Number(
  db.prepare(`INSERT INTO users (first_name, last_name, email, password_hash) VALUES ('S', 'W', 'sw@example.com', 'x')`).run().lastInsertRowid,
);
function makeProduct(name, colour = 'Red') {
  return Number(
    db.prepare(`INSERT INTO products (name, category, price_cents, colour, stock) VALUES (?, 'Toys', 1000, ?, 5)`).run(name, colour).lastInsertRowid,
  );
}
function review(productId, rating, userId = reviewer) {
  db.prepare(`INSERT INTO reviews (product_id, user_id, rating, body) VALUES (?, ?, ?, 'A fine product.')`).run(productId, userId, rating);
}

// Ratingzz Five: 5.0 | Ratingzz Mixed: 4.5 (two colours, one review each) | Ratingzz Three: 3.0
// Ratingzz None: no reviews.
const five = makeProduct('Ratingzz Five');
const mixedRed = makeProduct('Ratingzz Mixed', 'Red');
const mixedBlue = makeProduct('Ratingzz Mixed', 'Blue');
const three = makeProduct('Ratingzz Three');
const none = makeProduct('Ratingzz None');
review(five, 5);
review(mixedRed, 5);
review(mixedBlue, 4, reviewer2);
review(three, 3);

const cardIds = (html) =>
  [...html.matchAll(/<article class="product-card[^"]*" data-product-id="(\d+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
const ids = async (query) => cardIds((await browser.request(`/products?q=ratingzz${query}`)).html);

test('"4 stars & up" keeps products whose average is at least 4, every colour of them', async () => {
  assert.deepEqual(await ids('&rating=4'), [five, mixedRed, mixedBlue].sort((a, b) => a - b));
});

test('"3 stars & up" includes the 3.0 product; products with no reviews only show without the filter', async () => {
  assert.deepEqual(await ids('&rating=3'), [five, mixedRed, mixedBlue, three].sort((a, b) => a - b));
  assert.deepEqual(await ids(''), [five, mixedRed, mixedBlue, three, none].sort((a, b) => a - b));
});

test('the rating filter combines with the other filters', async () => {
  assert.deepEqual(await ids('&rating=4&colour=Blue'), [mixedBlue]);
});

test('the sidebar has the rating choices, keeps the choice, and shows a removable chip', async () => {
  const { html } = await browser.request('/products?q=ratingzz&rating=4');
  const form = html.match(/<form class="filter-form[^"]*"[^>]*>[\s\S]*?<\/form>/)[0];
  assert.match(form, /<legend class="h6">Rating<\/legend>/);
  for (const value of ['4', '3', '2', '1']) assert.match(form, new RegExp(`name="rating" value="${value}"`));
  assert.match(form, /name="rating" value="4" checked/);
  assert.match(form, /name="rating" value=""/); // "Any rating"
  assert.match(form, /1 star &amp; up/);
  assert.match(form, /2 stars &amp; up/);
  assert.match(html, /href="\/products\?q=ratingzz" aria-label="Remove filter 4\+ stars"/);
});

test('a bad rating value is ignored', async () => {
  assert.equal((await ids('&rating=9')).length, 5);
  assert.equal((await ids('&rating=abc')).length, 5);
  assert.equal(catalog.parseListingQuery({ rating: '5' }).rating, null);
  assert.equal(catalog.parseListingQuery({ rating: '2' }).rating, 2);
});

test('a rating that matches nothing says the filters emptied the results', async () => {
  const { html } = await browser.request('/products?q=ratingzz%20three&rating=4');
  assert.equal(cardIds(html).length, 0);
  assert.match(html, /Clear all/);
});
