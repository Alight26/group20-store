// Integration tests for UI-3 Search / Browse products: the S1 home page, the S2 listing (category,
// search, sort, pages) and the S3 product page. They run the real Express app on a free port against
// an in-memory SQLite database filled with the normal seed data (23 products, ids 1-23).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createClient, db } = require('./helpers/server');
const { seed, CATEGORIES } = require('../db/seed');

let server;
let browser;
test.before(async () => {
  await seed(db);
  server = await startServer();
  browser = createClient(server.base);
});
test.after(async () => { await server.close(); });

const get = (path) => browser.request(path);

// Some tests add products, so expected lists are read from the database instead of hard-coded.
function idsWhere(sql, ...args) {
  return db.prepare(`SELECT id FROM products ${sql}`).all(...args).map((row) => row.id);
}
const totalProducts = () => db.prepare('SELECT COUNT(*) AS n FROM products').get().n;

let productNumber = 0;
function makeProduct({ name, description = null, category = 'Toys', priceCents = 1000, colour = null, size = null, stock = 5 } = {}) {
  productNumber += 1;
  const result = db
    .prepare(
      `INSERT INTO products (name, description, category, price_cents, colour, size, stock)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(name || `Test Product ${productNumber}`, description, category, priceCents, colour, size, stock);
  return Number(result.lastInsertRowid);
}

// ---------- Small readers for the HTML ----------

// The product ids of the cards on a page, in order.
function cardIds(html) {
  return [...html.matchAll(/<article class="product-card[^"]*" data-product-id="(\d+)"/g)].map((m) => Number(m[1]));
}
// The HTML of one card.
function cardHtml(html, id) {
  const start = html.indexOf(`data-product-id="${id}"`);
  assert.ok(start >= 0, `card ${id} is on the page`);
  return html.slice(start, html.indexOf('</article>', start));
}
function resultCount(html) {
  const match = html.match(/<p class="result-count[^"]*">([^<]*)<\/p>/);
  return match ? match[1].trim() : null;
}
function heading(html) {
  const match = html.match(/<h1[^>]*>([^<]*)<\/h1>/);
  return match ? match[1].trim() : null;
}
// The breadcrumb items as text, e.g. ['Home', 'Electronics'].
function breadcrumb(html) {
  const match = html.match(/<ol class="breadcrumb[^"]*">([\s\S]*?)<\/ol>/);
  assert.ok(match, 'page has a breadcrumb');
  return [...match[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
}
// The page links under the grid: [{ label, href, current }].
function pageLinks(html) {
  const match = html.match(/<nav aria-label="Pages">([\s\S]*?)<\/nav>/);
  if (!match) return [];
  return [...match[1].matchAll(/<a class="page-link" href="([^"]*)"([^>]*)>([^<]*)<\/a>/g)].map((m) => ({
    href: m[1],
    current: /aria-current="page"/.test(m[2]),
    label: m[3].trim(),
  }));
}
function searchBoxValue(html) {
  const match = html.match(/<input id="site-search"[^>]*>/);
  assert.ok(match, 'header has the search box');
  const value = match[0].match(/value="([^"]*)"/);
  return value ? value[1] : '';
}

// ---------- AC1 Home (S1) ----------

test('home shows the hero with Shop Now, 7 category tiles and the first 8 in-stock products (AC1)', async () => {
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(home.html, /<a[^>]*href="\/products"[^>]*>Shop Now/);

  const tiles = home.html.match(/<section[^>]*aria-labelledby="category-heading"[\s\S]*?<\/section>/);
  assert.ok(tiles, 'Shop by Category section');
  assert.match(tiles[0], /Shop by Category/);
  for (const category of CATEGORIES) {
    const href = `/products?category=${encodeURIComponent(category)}`;
    assert.ok(tiles[0].includes(`href="${href}"`), `tile for ${category}`);
  }

  // Featured: the first 8 products that are in stock (ids 4 and 11 are sold out in the seed).
  assert.deepEqual(cardIds(home.html), idsWhere('WHERE stock > 0 ORDER BY id LIMIT 8'));
  assert.deepEqual(cardIds(home.html), [1, 2, 3, 5, 6, 7, 8, 9]);
  const card = cardHtml(home.html, 5);
  assert.match(card, /class="img-placeholder"/);
  assert.match(card, /Cotton T-Shirt/);
  assert.match(card, /\$19\.99/);
  assert.match(card, /Add to cart/);
  assert.match(home.html, /<a[^>]*href="\/products"[^>]*>View all/);
  // Ratings are Sprint 2 (REP-3).
  assert.doesNotMatch(home.html, /★/);
});

// ---------- AC2 All products ----------

test('All, Categories and Shop Now open the listing with every product (AC2)', async () => {
  const home = await get('/');
  assert.match(home.html, /<a class="nav-link[^"]*" href="\/products"[^>]*>All<\/a>/);
  assert.match(home.html, /<a class="nav-link[^"]*" href="\/products"[^>]*>Categories<\/a>/);

  const all = await get('/products');
  assert.equal(all.status, 200);
  assert.equal(heading(all.html), 'All products');
  assert.deepEqual(breadcrumb(all.html), ['Home', 'All products']);
  assert.deepEqual(cardIds(all.html), idsWhere('ORDER BY id LIMIT 12'));
  assert.equal(resultCount(all.html), `Showing 1-12 of ${totalProducts()} results`);
  // On the listing, Categories and All are the current links. Only the breadcrumb says
  // "current page", so a screen reader announces it once; the header links say "true".
  assert.match(all.html, /<a class="nav-link active" href="\/products" aria-current="true">Categories<\/a>/);
  assert.match(all.html, /<a class="nav-link active" href="\/products" aria-current="true">All<\/a>/);
  assert.equal(all.html.match(/aria-current="page"/g).length, 2); // breadcrumb + page 1 link
});

// ---------- AC3 Category ----------

test('a category shows only that category, with heading and breadcrumb (AC3)', async () => {
  const page = await get(`/products?category=${encodeURIComponent('Home & Kitchen')}`);
  assert.equal(page.status, 200);
  assert.equal(heading(page.html), 'Home &amp; Kitchen');
  assert.deepEqual(breadcrumb(page.html), ['Home', 'Home &amp; Kitchen']);
  assert.deepEqual(cardIds(page.html), idsWhere("WHERE category = 'Home & Kitchen' ORDER BY id"));
  assert.deepEqual(cardIds(page.html), [9, 10, 11]);
  assert.equal(resultCount(page.html), 'Showing 1-3 of 3 results');
  // The category bar marks it as the current one; only the breadcrumb says "current page".
  assert.match(page.html, /<a class="nav-link active" href="\/products\?category=Home%20%26%20Kitchen" aria-current="true">Home &amp; Kitchen<\/a>/);
  assert.match(page.html, /<a class="nav-link active" href="\/products" aria-current="true">Categories<\/a>/);
  assert.deepEqual(page.html.match(/aria-current="page"/g), ['aria-current="page"']);

  // Capitals do not matter in the URL either.
  const lower = await get('/products?category=electronics');
  assert.equal(heading(lower.html), 'Electronics');
  assert.deepEqual(cardIds(lower.html), idsWhere("WHERE category = 'Electronics' ORDER BY id"));
});

test('an unknown category shows a clear message and a link to all products (AC3)', async () => {
  const page = await get('/products?category=Garden');
  assert.equal(page.status, 200);
  assert.deepEqual(cardIds(page.html), []);
  assert.match(page.html, /No products in this category\./);
  assert.match(page.html, /<a[^>]*href="\/products"[^>]*>See all products<\/a>/);
});

// ---------- AC4 Search ----------

test('search matches name, description, category and colour, ignoring capitals (AC4)', async () => {
  const cases = [
    ['headphones', [1, 2]],     // name
    ['HEADPHONES', [1, 2]],     // capitals
    ['battery', [1, 2]],        // description ("30-hour battery")
    ['kitchen', [9, 10, 11]],   // category
    ['purple', [12]],           // colour
    ['shirt', [5, 6, 8]],       // part of a word: T-Shirt, Sweatshirt
  ];
  for (const [words, ids] of cases) {
    const page = await get(`/products?q=${encodeURIComponent(words)}`);
    assert.equal(page.status, 200);
    assert.deepEqual(cardIds(page.html), ids, `search "${words}"`);
    assert.equal(heading(page.html), 'Search results');
    assert.deepEqual(breadcrumb(page.html), ['Home', 'Search']);
  }
});

test('every word must match, and the words stay in the search box (AC4)', async () => {
  const page = await get(`/products?q=${encodeURIComponent('  cotton   BLUE ')}`);
  assert.deepEqual(cardIds(page.html), [5]);
  assert.equal(searchBoxValue(page.html), 'cotton   BLUE');

  // Only spaces: the same as no search.
  const blank = await get('/products?q=%20%20');
  assert.equal(heading(blank.html), 'All products');
  assert.equal(searchBoxValue(blank.html), '');
  // Other pages start with an empty search box.
  assert.equal(searchBoxValue((await get('/')).html), '');
});

test('search words with %, _ or a quote are matched as plain text (AC4)', async () => {
  const tote = makeProduct({ name: '100% Cotton Tote' });
  const percent = await get('/products?q=%25');
  assert.equal(percent.status, 200);
  // Only the tote and the T-shirts ("Soft 100% cotton") contain a real %; it is not a wildcard.
  assert.deepEqual(cardIds(percent.html), [5, 6, tote], '% does not match everything');

  const underscore = await get('/products?q=_');
  assert.deepEqual(cardIds(underscore.html), [], '_ does not match any one letter');

  const quote = await get(`/products?q=${encodeURIComponent("it's")}`);
  assert.equal(quote.status, 200);
  assert.match(quote.html, /No products match "it&#39;s"/);

  const injection = await get(`/products?q=${encodeURIComponent("' OR 1=1 --")}`);
  assert.equal(injection.status, 200);
  assert.deepEqual(cardIds(injection.html), []);
});

// ---------- AC5 Result count and cards ----------

test('results say "Showing A-B of N results for "words"" and each card has the details (AC5)', async () => {
  const page = await get('/products?q=cotton');
  const expected = idsWhere("WHERE name LIKE '%cotton%' OR description LIKE '%cotton%' ORDER BY id");
  assert.equal(resultCount(page.html), `Showing 1-${expected.length} of ${expected.length} results for "cotton"`);

  const card = cardHtml(page.html, 5);
  assert.match(card, /class="img-placeholder"/);
  assert.match(card, /<a[^>]*href="\/products\/5"[^>]*>Cotton T-Shirt<\/a>/);
  assert.match(card, /Blue, Size M/);
  assert.match(card, /\$19\.99/);
  assert.match(card, /In stock \(30 left\)/);
  assert.match(card, /aria-label="Add Cotton T-Shirt \(Blue, M\) to cart"/);

  // A sold-out product says so and its button is disabled.
  const watch = cardHtml((await get('/products?q=watch')).html, 4);
  assert.match(watch, /Out of stock/);
  assert.match(watch, /<button[^>]*disabled[^>]*>Out of stock<\/button>/);
});

// ---------- AC6 No matches ----------

test('no matches says so, with a link back to all products (AC6)', async () => {
  const page = await get('/products?q=zzzz');
  assert.equal(page.status, 200);
  assert.deepEqual(cardIds(page.html), []);
  assert.match(page.html, /No products match "zzzz"/);
  assert.match(page.html, /<a[^>]*href="\/products"[^>]*>See all products<\/a>/);
  assert.equal(resultCount(page.html), null);

  // The words are shown as text, never as HTML.
  const script = await get(`/products?q=${encodeURIComponent('<script>x</script>')}`);
  assert.doesNotMatch(script.html, /<script>x<\/script>/);
  assert.match(script.html, /No products match "&lt;script&gt;x&lt;\/script&gt;"/);
});

// ---------- AC7 Sort ----------

test('sort by Featured, price both ways and name A-Z (AC7)', async () => {
  const orders = {
    '': 'ORDER BY id',
    featured: 'ORDER BY id',
    price_asc: 'ORDER BY price_cents ASC, id ASC',
    price_desc: 'ORDER BY price_cents DESC, id ASC',
    name_asc: 'ORDER BY name COLLATE NOCASE ASC, id ASC',
    nonsense: 'ORDER BY id',
  };
  for (const [sort, orderBy] of Object.entries(orders)) {
    const page = await get(`/products?category=Electronics&sort=${sort}`);
    assert.deepEqual(cardIds(page.html), idsWhere(`WHERE category = 'Electronics' ${orderBy}`), `sort=${sort}`);
  }

  const page = await get('/products?q=shirt&sort=price_desc');
  // The sort form keeps the search and shows the chosen order.
  const form = page.html.match(/<form[^>]*class="sort-form[\s\S]*?<\/form>/)[0];
  assert.match(form, /<input type="hidden" name="q" value="shirt">/);
  assert.match(form, /<label[^>]*for="sort"[^>]*>Sort by/);
  assert.match(form, /<option value="price_desc" selected>Price high to low<\/option>/);
  for (const label of ['Featured', 'Price low to high', 'Price high to low', 'Name A-Z']) {
    assert.ok(form.includes(`>${label}</option>`), label);
  }
  assert.match(form, /<button[^>]*type="submit"/);

  // On a category listing the sort form keeps the category too.
  const toys = await get('/products?category=Toys&sort=name_asc');
  const toysForm = toys.html.match(/<form[^>]*class="sort-form[\s\S]*?<\/form>/)[0];
  assert.match(toysForm, /<input type="hidden" name="category" value="Toys">/);
  assert.doesNotMatch(toysForm, /name="q"/);
});

// ---------- AC8 Pages ----------

test('12 per page with page links; a page past the end shows the last page (AC8)', async () => {
  const all = idsWhere('ORDER BY id');
  const total = all.length;
  const lastPage = Math.ceil(total / 12);

  const first = await get('/products');
  const links = pageLinks(first.html);
  const numbers = Array.from({ length: lastPage }, (_, i) => String(i + 1));
  assert.deepEqual(links.filter((l) => /^\d+$/.test(l.label)).map((l) => l.label), numbers);
  assert.equal(links.find((l) => l.label === '1').current, true);
  assert.equal(links.find((l) => l.label === '2').href, '/products?page=2');

  const second = await get('/products?page=2');
  assert.deepEqual(cardIds(second.html), all.slice(12, 24));
  assert.equal(resultCount(second.html), `Showing 13-${Math.min(24, total)} of ${total} results`);
  assert.equal(pageLinks(second.html).find((l) => l.label === '2').current, true);

  const past = await get('/products?page=999');
  assert.deepEqual(cardIds(past.html), all.slice((lastPage - 1) * 12));

  for (const bad of ['0', '-1', 'abc', '1.5']) {
    const page = await get(`/products?page=${bad}`);
    assert.deepEqual(cardIds(page.html), all.slice(0, 12), `page=${bad} shows page 1`);
  }
});

test('search, category and sort are kept on every page link (AC7, AC8)', async () => {
  // 14 matching toys, so there are two pages.
  for (let i = 1; i <= 14; i += 1) makeProduct({ name: `Pager Toy ${i}`, priceCents: 500 + i });
  const expected = idsWhere("WHERE name LIKE 'Pager Toy%' ORDER BY price_cents DESC, id ASC");

  const first = await get('/products?q=pager&category=Toys&sort=price_desc');
  assert.deepEqual(cardIds(first.html), expected.slice(0, 12));
  assert.equal(resultCount(first.html), 'Showing 1-12 of 14 results for "pager"');
  const next = pageLinks(first.html).find((l) => l.label === '2');
  assert.equal(next.href, '/products?q=pager&amp;category=Toys&amp;sort=price_desc&amp;page=2');

  const second = await get(next.href.replaceAll('&amp;', '&'));
  assert.deepEqual(cardIds(second.html), expected.slice(12));
  assert.equal(resultCount(second.html), 'Showing 13-14 of 14 results for "pager"');
  assert.equal(heading(second.html), 'Toys');
  assert.equal(searchBoxValue(second.html), 'pager');
  const back = pageLinks(second.html).find((l) => l.label === '1');
  assert.equal(back.href, '/products?q=pager&amp;category=Toys&amp;sort=price_desc');
});

// ---------- AC9 Product page (S3) ----------

test('clicking a card opens the product page with stock, colours, quantity and Add to cart (AC9)', async () => {
  const listing = await get('/products');
  assert.match(cardHtml(listing.html, 5), /href="\/products\/5"/);

  const page = await get('/products/5');
  assert.equal(page.status, 200);
  assert.deepEqual(breadcrumb(page.html), ['Home', 'Clothing', 'Cotton T-Shirt']);
  assert.match(page.html, /<a href="\/products\?category=Clothing">Clothing<\/a>/);
  assert.equal(heading(page.html), 'Cotton T-Shirt');
  assert.match(page.html, /\$19\.99/);
  assert.match(page.html, /In stock \(30 left\)/);
  assert.match(page.html, /Soft 100% cotton crew-neck tee\./);
  assert.match(page.html, /class="img-placeholder/);

  // Colour: this row's colour is current; the other row with the same name is a link.
  const colours = page.html.match(/<div[^>]*aria-labelledby="colour-label"[\s\S]*?<\/div>/)[0];
  assert.match(colours, /<a class="btn[^"]*active[^"]*" href="\/products\/5" aria-current="page">Blue, M<\/a>/);
  assert.match(colours, /<a class="btn[^"]*" href="\/products\/6">Black, L<\/a>/);
  assert.match(page.html, /Size: M/);

  assert.match(page.html, /<input id="quantity-5"[^>]*name="quantity"/);
  assert.match(page.html, /aria-label="Add Cotton T-Shirt \(Blue, M\) to cart"/);
  // The product page belongs to Categories in the header.
  assert.match(page.html, /<a class="nav-link active" href="\/products" aria-current="true">Categories<\/a>/);
  // UI-5 and REP-3: a guest sees Add to Wishlist (it asks them to log in) and the reviews section.
  assert.match(page.html, /Add to Wishlist/);
  assert.match(page.html, /Customer Reviews/);
});

test('a sold-out product page says Out of stock with no quantity box (AC9)', async () => {
  const page = await get('/products/4');
  assert.match(page.html, /Out of stock/);
  assert.doesNotMatch(page.html, /In stock/);
  assert.doesNotMatch(page.html, /name="quantity"/);
  assert.match(page.html, /<button[^>]*disabled[^>]*>Out of stock<\/button>/);
});

test('a product with no colour has no colour buttons (AC9)', async () => {
  const page = await get('/products/15');
  assert.equal(heading(page.html), 'The Pragmatic Programmer');
  assert.doesNotMatch(page.html, /colour-label/);
});

// ---------- AC10 Unknown product ----------

test('an unknown or invalid product id shows the 404 page (AC10)', async () => {
  for (const path of ['/products/99999', '/products/0', '/products/abc', '/products/1.5', '/products/-2']) {
    const page = await get(path);
    assert.equal(page.status, 404, path);
    assert.match(page.html, /Sorry, we could not find that page\./);
  }
});

// ---------- Odd input never breaks a page ----------

test('repeated or odd query values are handled without an error', async () => {
  const page = await get('/products?q=cotton&q=blue&category=Clothing&category=Toys&sort=price_asc&sort=x&page=1&page=2');
  assert.equal(page.status, 200);
  const long = await get(`/products?q=${'a '.repeat(500)}`);
  assert.equal(long.status, 200);
});

// ---------- Cart link ----------

test('Continue shopping on the cart goes to the product listing', async () => {
  const cart = await createClient(server.base).request('/cart');
  assert.match(cart.html, /<a[^>]*href="\/products"[^>]*>[^<]*Continue shopping/);
});
