// Integration tests for UI-4 Filter products: the Filters sidebar on the S2 listing (price, colour,
// size), the active-filter chips, Clear all and the no-match message. They run the real Express app
// against an in-memory SQLite database with the normal seed data. On a fresh database the 4 Clothing
// rows are ids 5-8:
//   5 Cotton T-Shirt $19.99 Blue M   6 Cotton T-Shirt $19.99 Black L
//   7 Denim Jeans   $49.99 Blue M   8 Hooded Sweatshirt $39.99 Grey XL
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createClient, db } = require('./helpers/server');
const { seed } = require('../db/seed');
const catalog = require('../lib/catalog');

let server;
let browser;
test.before(async () => {
  await seed(db);
  server = await startServer();
  browser = createClient(server.base);
});
test.after(async () => { await server.close(); });

const get = (path) => browser.request(path);

function makeProduct({ name, category = 'Toys', priceCents = 1000, colour = null, size = null, stock = 5 } = {}) {
  const result = db
    .prepare(
      `INSERT INTO products (name, description, category, price_cents, colour, size, stock)
       VALUES (?, NULL, ?, ?, ?, ?, ?)`,
    )
    .run(name, category, priceCents, colour, size, stock);
  return Number(result.lastInsertRowid);
}

// ---------- Small readers for the HTML ----------

const decode = (href) => href.replaceAll('&amp;', '&');

function cardIds(html) {
  return [...html.matchAll(/<article class="product-card[^"]*" data-product-id="(\d+)"/g)].map((m) => Number(m[1]));
}
function resultCount(html) {
  const match = html.match(/<p class="result-count[^"]*">([^<]*)<\/p>/);
  return match ? match[1].trim() : null;
}
// The Filters sidebar form.
function filterForm(html) {
  const match = html.match(/<form class="filter-form[^"]*"[^>]*>[\s\S]*?<\/form>/);
  assert.ok(match, 'page has the Filters form');
  return match[0];
}
// The values of the checkboxes called name, in order, and which are ticked.
function checkboxes(formHtml, name) {
  return [...formHtml.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => tag.includes(`name="${name}"`))
    .map((tag) => ({ value: tag.match(/value="([^"]*)"/)[1], checked: / checked/.test(tag), id: tag.match(/id="([^"]*)"/)[1] }));
}
function hiddenInputs(formHtml) {
  return [...formHtml.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map((m) => [m[1], m[2]]);
}
function inputValue(html, id) {
  const tag = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
  assert.ok(tag, `input #${id} is on the page`);
  const value = tag[0].match(/value="([^"]*)"/);
  return value ? value[1] : '';
}
// The active-filter chips above the grid: [{ text, href, label }].
function chips(html) {
  return [...html.matchAll(/<a class="filter-chip[^"]*" href="([^"]*)" aria-label="([^"]*)">([\s\S]*?)<\/a>/g)].map((m) => ({
    href: decode(m[1]),
    label: m[2],
    text: m[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
  }));
}
function clearAllHrefs(html) {
  return [...html.matchAll(/<a[^>]*class="[^"]*clear-filters[^"]*"[^>]*href="([^"]*)"|<a[^>]*href="([^"]*)"[^>]*class="[^"]*clear-filters[^"]*"/g)]
    .map((m) => decode(m[1] || m[2]));
}
function messages(html) {
  const match = html.match(/<div class="filter-messages[^"]*" role="alert">([\s\S]*?)<\/div>/);
  if (!match) return [];
  return [...match[1].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1].trim());
}

// ---------- AC1 the sidebar ----------

test('the listing has a Filters sidebar with price boxes, colours, sizes, Apply Filters and Clear all (AC1)', async () => {
  const page = await get('/products?category=Clothing');
  assert.equal(page.status, 200);
  const form = filterForm(page.html);
  assert.match(form, /action="\/products"/);
  assert.match(form, /method="get"/);
  assert.match(page.html, /<h2[^>]*>Filters<\/h2>/);

  // Labelled price boxes in dollars, cents allowed, no negatives.
  for (const [id, name, label] of [['filter-min', 'min', 'Min price'], ['filter-max', 'max', 'Max price']]) {
    assert.match(form, new RegExp(`<label[^>]*for="${id}"[^>]*>${label}</label>`));
    const tag = form.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))[0];
    assert.match(tag, new RegExp(`name="${name}"`));
    assert.match(tag, /type="number"/);
    assert.match(tag, /min="0"/);
    assert.match(tag, /step="0.01"/);
  }

  // Options = the colours and sizes in Clothing; every checkbox has its own label.
  const colours = checkboxes(form, 'colour');
  assert.deepEqual(colours.map((c) => c.value), ['Black', 'Blue', 'Grey']);
  const sizes = checkboxes(form, 'size');
  assert.deepEqual(sizes.map((s) => s.value), ['M', 'L', 'XL']);
  for (const box of [...colours, ...sizes]) {
    assert.match(form, new RegExp(`<label[^>]*for="${box.id}"[^>]*>`), `${box.value} has a label`);
    assert.equal(box.checked, false);
  }
  assert.match(form, /<legend[^>]*>Price<\/legend>/);
  assert.match(form, /<legend[^>]*>Colour<\/legend>/);
  assert.match(form, /<legend[^>]*>Size<\/legend>/);

  assert.match(form, /<button type="submit"[^>]*>Apply Filters<\/button>/);
  assert.deepEqual(clearAllHrefs(page.html), ['/products?category=Clothing']);

  // The form carries the category along, and leaves the page number out (Apply starts at page 1).
  assert.deepEqual(hiddenInputs(form), [['category', 'Clothing']]);
  assert.doesNotMatch(form, /name="page"/);
});

// ---------- AC2 price ----------

test('price keeps products between min and max, both ends included (AC2)', async () => {
  const page = await get('/products?category=Clothing&min=19.99&max=39.99');
  assert.deepEqual(cardIds(page.html), [5, 6, 8]);
  assert.equal(inputValue(page.html, 'filter-min'), '19.99');
  assert.equal(inputValue(page.html, 'filter-max'), '39.99');
  assert.deepEqual(messages(page.html), []);

  // 19.99 * 100 is 1998.999... in JavaScript: it must still keep a $19.99 item.
  assert.deepEqual(cardIds((await get('/products?category=Clothing&max=19.99')).html), [5, 6]);
  assert.deepEqual(cardIds((await get('/products?category=Clothing&min=40')).html), [7]);
  // A typed $ and spaces are fine.
  assert.deepEqual(cardIds((await get('/products?category=Clothing&min=%2440&max=%2050%20')).html), [7]);
});

test('a bad price shows a clear message and is ignored (AC2)', async () => {
  for (const bad of ['abc', '-5', '10.999', '1e3', '12345678901']) {
    const page = await get(`/products?category=Clothing&min=${encodeURIComponent(bad)}`);
    assert.equal(page.status, 200, `min=${bad}`);
    assert.deepEqual(cardIds(page.html), [5, 6, 7, 8], `min=${bad} is ignored`);
    const shown = messages(page.html);
    assert.equal(shown.length, 1, `min=${bad} gives one message`);
    assert.match(shown[0], /Minimum price/);
    assert.match(shown[0], /Please enter a price like 20 or 19\.99\./);
    assert.deepEqual(chips(page.html), [], `min=${bad} has no chip`);
    assert.equal(inputValue(page.html, 'filter-min'), '');
  }

  // Only the bad side is ignored.
  const oneBad = await get('/products?category=Clothing&min=abc&max=20');
  assert.deepEqual(cardIds(oneBad.html), [5, 6]);
  assert.match(messages(oneBad.html)[0], /Minimum price/);

  const maxBad = await get('/products?category=Clothing&max=-1');
  assert.match(messages(maxBad.html)[0], /Maximum price/);
  assert.deepEqual(cardIds(maxBad.html), [5, 6, 7, 8]);

  // Empty boxes (Apply with nothing typed) are not an error.
  const empty = await get('/products?category=Clothing&min=&max=');
  assert.deepEqual(messages(empty.html), []);
  assert.deepEqual(cardIds(empty.html), [5, 6, 7, 8]);
});

test('min above max shows a message and both are ignored (AC2)', async () => {
  const page = await get('/products?category=Clothing&min=50&max=10');
  assert.deepEqual(cardIds(page.html), [5, 6, 7, 8]);
  const shown = messages(page.html);
  assert.equal(shown.length, 1);
  assert.match(shown[0], /Minimum price is above maximum price/);
  assert.deepEqual(chips(page.html), []);
});

// ---------- AC3, AC4 colour and size ----------

test('ticking colours shows products in any ticked colour, and the boxes stay ticked (AC3)', async () => {
  const page = await get('/products?category=Clothing&colour=Blue&colour=Grey');
  assert.deepEqual(cardIds(page.html), [5, 7, 8]);
  const colours = checkboxes(filterForm(page.html), 'colour');
  assert.deepEqual(colours.filter((c) => c.checked).map((c) => c.value), ['Blue', 'Grey']);

  assert.deepEqual(cardIds((await get('/products?category=Clothing&colour=Black')).html), [6]);
});

test('ticking sizes works the same way (AC4)', async () => {
  const page = await get('/products?category=Clothing&size=M&size=XL');
  assert.deepEqual(cardIds(page.html), [5, 7, 8]);
  const sizes = checkboxes(filterForm(page.html), 'size');
  assert.deepEqual(sizes.filter((s) => s.checked).map((s) => s.value), ['M', 'XL']);

  assert.deepEqual(cardIds((await get('/products?category=Clothing&size=L')).html), [6]);
});

// ---------- AC5 combined ----------

test('several filters together show only products matching all of them (AC5, design worked example)', async () => {
  const page = await get('/products?category=Clothing&min=10&max=50&colour=Blue&colour=Black&size=M');
  assert.deepEqual(cardIds(page.html), [5, 7]);
  assert.equal(resultCount(page.html), 'Showing 1-2 of 2 results');

  // Price and colour together: Blue under $20 is only the T-shirt.
  assert.deepEqual(cardIds((await get('/products?category=Clothing&colour=Blue&max=20')).html), [5]);
});

test('filters combine with search, sort and pages, and every link keeps them (AC5)', async () => {
  // 14 teal toys called "Filter Toy", plus look-alikes that one filter each rules out.
  for (let i = 1; i <= 14; i += 1) makeProduct({ name: `Filter Toy ${i}`, colour: 'Teal', size: 'S', priceCents: 1000 + i });
  makeProduct({ name: 'Filter Toy pink', colour: 'Pink', size: 'S', priceCents: 1050 });
  makeProduct({ name: 'Filter Toy big', colour: 'Teal', size: 'L', priceCents: 1050 });
  makeProduct({ name: 'Filter Toy dear', colour: 'Teal', size: 'S', priceCents: 9000 });
  makeProduct({ name: 'Other teal', colour: 'Teal', size: 'S', priceCents: 1050 });
  const expected = db
    .prepare("SELECT id FROM products WHERE name LIKE 'Filter Toy %' AND colour = 'Teal' AND size = 'S' AND price_cents <= 2000 ORDER BY price_cents DESC, id")
    .all()
    .map((row) => row.id);
  assert.equal(expected.length, 14);

  const url = '/products?q=filter&category=Toys&sort=price_desc&max=20&colour=Teal&size=S';
  const first = await get(url);
  assert.deepEqual(cardIds(first.html), expected.slice(0, 12));
  assert.equal(resultCount(first.html), 'Showing 1-12 of 14 results for "filter"');

  // Page links keep everything.
  const pageTwo = [...first.html.matchAll(/<a class="page-link" href="([^"]*)"[^>]*>2<\/a>/g)][0];
  assert.ok(pageTwo, 'there is a link to page 2');
  assert.equal(decode(pageTwo[1]), '/products?q=filter&category=Toys&sort=price_desc&max=20&colour=Teal&size=S&page=2');
  const second = await get(decode(pageTwo[1]));
  assert.deepEqual(cardIds(second.html), expected.slice(12));

  // The sort form keeps search, category and the filters.
  const sortForm = first.html.match(/<form class="sort-form[^"]*"[^>]*>[\s\S]*?<\/form>/)[0];
  assert.deepEqual(hiddenInputs(sortForm), [['q', 'filter'], ['category', 'Toys'], ['max', '20'], ['colour', 'Teal'], ['size', 'S']]);

  // The Filters form keeps search, category and sort (and no page, so Apply starts at page 1).
  assert.deepEqual(hiddenInputs(filterForm(second.html)), [['q', 'filter'], ['category', 'Toys'], ['sort', 'price_desc']]);
  assert.doesNotMatch(filterForm(second.html), /name="page"/);
});

// ---------- AC6 chips ----------

test('active filters show as chips and each x removes just that filter (AC6)', async () => {
  const page = await get('/products?category=Clothing&min=10&max=50&colour=Blue&colour=Black&size=M');
  const shown = chips(page.html);
  assert.deepEqual(shown.map((c) => c.text), ['$10-$50 ×', 'Blue ×', 'Black ×', 'Size M ×']);
  assert.deepEqual(shown.map((c) => c.label), [
    'Remove filter $10-$50', 'Remove filter Blue', 'Remove filter Black', 'Remove filter Size M',
  ]);
  assert.deepEqual(shown.map((c) => c.href), [
    '/products?category=Clothing&colour=Blue&colour=Black&size=M',
    '/products?category=Clothing&min=10&max=50&colour=Black&size=M',
    '/products?category=Clothing&min=10&max=50&colour=Blue&size=M',
    '/products?category=Clothing&min=10&max=50&colour=Blue&colour=Black',
  ]);

  // Following a chip drops only that filter.
  const noSize = await get(shown[3].href);
  assert.deepEqual(cardIds(noSize.html), [5, 6, 7]);
  assert.deepEqual(chips(noSize.html).map((c) => c.text), ['$10-$50 ×', 'Blue ×', 'Black ×']);
});

test('a one-sided price shows "From $10" or "Up to $50", and cents are kept (AC6)', async () => {
  assert.deepEqual(chips((await get('/products?min=10')).html).map((c) => c.text), ['From $10 ×']);
  assert.deepEqual(chips((await get('/products?max=50')).html).map((c) => c.text), ['Up to $50 ×']);
  const cents = chips((await get('/products?min=9.5&max=19.99')).html);
  assert.deepEqual(cents.map((c) => c.text), ['$9.50-$19.99 ×']);
  assert.equal(cents[0].href, '/products');
});

test('a chip keeps search, category and sort but goes back to page 1 (AC6)', async () => {
  const page = await get('/products?q=shirt&category=Clothing&sort=price_asc&colour=Blue&page=1');
  assert.deepEqual(chips(page.html).map((c) => c.href), ['/products?q=shirt&category=Clothing&sort=price_asc']);
});

// ---------- AC7 Clear all ----------

test('Clear all removes every filter but keeps search, category and sort (AC7)', async () => {
  const page = await get('/products?q=cotton&category=Clothing&sort=price_desc&min=1&max=100&colour=Black&size=L');
  assert.deepEqual(cardIds(page.html), [6]);
  const hrefs = clearAllHrefs(page.html);
  assert.ok(hrefs.length >= 1);
  for (const href of hrefs) assert.equal(href, '/products?q=cotton&category=Clothing&sort=price_desc');

  const cleared = await get(hrefs[0]);
  assert.deepEqual(cardIds(cleared.html), [5, 6]);
  assert.deepEqual(chips(cleared.html), []);
  assert.equal(resultCount(cleared.html), 'Showing 1-2 of 2 results for "cotton"');
});

// ---------- AC8 nothing matches ----------

test('nothing matches: "No products match these filters" with a Clear all link (AC8)', async () => {
  // Purple is not a Clothing colour (F4): it still applies, shows its chip and gives the message.
  const page = await get('/products?category=Clothing&colour=Purple');
  assert.equal(page.status, 200);
  assert.deepEqual(cardIds(page.html), []);
  assert.match(page.html, /No products match these filters/);
  assert.ok(clearAllHrefs(page.html).length >= 2, 'Clear all in the sidebar and in the message');
  for (const href of clearAllHrefs(page.html)) assert.equal(href, '/products?category=Clothing');
  assert.deepEqual(chips(page.html).map((c) => c.text), ['Purple ×']);
  // The sidebar stays so the customer can change the filters.
  assert.deepEqual(checkboxes(filterForm(page.html), 'colour').map((c) => c.value), ['Black', 'Blue', 'Grey']);

  // Without filters, UI-3's own messages are unchanged.
  const search = await get('/products?q=zzzznothing');
  assert.doesNotMatch(search.html, /No products match these filters/);
  assert.match(search.html, /No products match &#34;zzzznothing&#34;\.|No products match "zzzznothing"\./);
});

// ---------- AC9 count ----------

test('the result count updates with the filters (AC9)', async () => {
  assert.equal(resultCount((await get('/products?category=Clothing')).html), 'Showing 1-4 of 4 results');
  assert.equal(resultCount((await get('/products?category=Clothing&colour=Blue')).html), 'Showing 1-2 of 2 results');
  assert.equal(resultCount((await get('/products?category=Clothing&colour=Grey')).html), 'Showing 1-1 of 1 result');
});

// ---------- Options (facets) ----------

test('colour and size options come from the search and category only, not from the filters (Q2)', async () => {
  const page = await get('/products?category=Clothing&colour=Blue&size=M&max=20');
  const form = filterForm(page.html);
  assert.deepEqual(checkboxes(form, 'colour').map((c) => c.value), ['Black', 'Blue', 'Grey']);
  assert.deepEqual(checkboxes(form, 'size').map((s) => s.value), ['M', 'L', 'XL']);

  // A search narrows the options.
  const search = filterForm((await get('/products?q=jeans')).html);
  assert.deepEqual(checkboxes(search, 'colour').map((c) => c.value), ['Blue']);
  assert.deepEqual(checkboxes(search, 'size').map((s) => s.value), ['M']);
});

test('sizes are listed XS, S, M, L, XL, XXL then others; empty colours and sizes are skipped (F5)', async () => {
  for (const [size, colour] of [['XXL', 'Red'], ['10', ''], ['XS', 'Red'], ['S', null], ['L', 'Amber'], ['', 'Zinc']]) {
    makeProduct({ name: `Sized thing ${size || 'none'}`, category: 'Beauty', size, colour });
  }
  const form = filterForm((await get('/products?q=sized')).html);
  assert.deepEqual(checkboxes(form, 'size').map((s) => s.value), ['XS', 'S', 'L', 'XXL', '10']);
  assert.deepEqual(checkboxes(form, 'colour').map((c) => c.value), ['Amber', 'Red', 'Zinc']);
});

// ---------- Odd input ----------

test('SQL-like text in colour or size is just a value that matches nothing', async () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  for (const url of [
    "/products?colour=' OR 1=1 --",
    "/products?size=M') OR ('1'='1",
    '/products?colour=Blue%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E',
  ]) {
    const page = await get(url.replaceAll(' ', '%20'));
    assert.equal(page.status, 200, url);
    assert.deepEqual(cardIds(page.html), [], url);
    assert.match(page.html, /No products match these filters/);
    assert.doesNotMatch(page.html, /<script>alert/);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM products').get().n, before);
});

test('parseListingQuery cleans prices, colours and sizes', () => {
  const settings = catalog.parseListingQuery({
    min: '$19.99', max: ' 100 ', colour: ['Blue', ' Blue ', '', 'Black'], size: 'M',
  });
  assert.equal(settings.min, 1999);
  assert.equal(settings.max, 10000);
  assert.deepEqual(settings.colours, ['Blue', 'Black']);
  assert.deepEqual(settings.sizes, ['M']);
  assert.deepEqual(settings.messages, []);

  const zero = catalog.parseListingQuery({ min: '0', max: '0.5' });
  assert.equal(zero.min, 0);
  assert.equal(zero.max, 50);

  const none = catalog.parseListingQuery({});
  assert.equal(none.min, null);
  assert.equal(none.max, null);
  assert.deepEqual(none.colours, []);
  assert.deepEqual(none.sizes, []);
  assert.deepEqual(none.messages, []);

  // The browser's number box accepts and sends ".5" and ".99", so they are good prices.
  const noLeadingZero = catalog.parseListingQuery({ min: '.5', max: '$.99' });
  assert.equal(noLeadingZero.min, 50);
  assert.equal(noLeadingZero.max, 99);
  assert.deepEqual(noLeadingZero.messages, []);

  const bad = catalog.parseListingQuery({ min: '10.', max: '.' });
  assert.equal(bad.min, null);
  assert.equal(bad.max, null);
  assert.equal(bad.messages.length, 2);
  assert.equal(catalog.parseListingQuery({ min: '.123' }).min, null);
});

test('a price typed without a leading zero (".5") is used, not ignored (AC2)', async () => {
  const page = await get('/products?category=Clothing&min=.5');
  assert.deepEqual(messages(page.html), []);
  assert.deepEqual(cardIds(page.html).sort(), [5, 6, 7, 8]);
  assert.equal(inputValue(page.html, 'filter-min'), '0.50');

  const max = await get('/products?category=Clothing&max=.5');
  assert.deepEqual(messages(max.html), []);
  assert.deepEqual(cardIds(max.html), []);
  assert.match(max.html, /No products match these filters/);
});

test('the page heading comes before the Filters heading and panel (screen readers, phones)', async () => {
  const { html } = await get('/products?category=Clothing');
  const h1 = html.indexOf('<h1');
  assert.ok(h1 !== -1);
  assert.ok(h1 < html.indexOf('id="filters-heading"'), 'h1 before the Filters h2');
  assert.ok(html.indexOf('class="result-count') < html.indexOf('<form class="filter-form'), 'result count before the filters');
});

test('a search that matches nothing does not blame the filters', async () => {
  const page = await get('/products?q=zzzznothing&max=20');
  assert.doesNotMatch(page.html, /No products match these filters/);
  assert.match(page.html, /No products match &#34;zzzznothing&#34;\.|No products match "zzzznothing"\./);
  // The chip and Clear all are still there to undo the price.
  assert.deepEqual(chips(page.html).map((c) => c.text), ['Up to $20 ×']);
});
