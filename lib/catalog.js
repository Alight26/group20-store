// UI-3 Search / Browse and UI-4 Filters: turns the listing URL
// (/products?q=...&category=...&sort=...&page=...&min=...&max=...&colour=...&size=...)
// into a database query, in one place.
//
//   parseListingQuery(req.query)  -> { q, category, sort, page, min, max, colours, sizes, messages }
//                                    (clean values, never throws; messages = bad prices to show)
//   buildProductQuery(params)     -> { sql, countSql, args }       (SQL with ? placeholders only)
//   findProducts(params)          -> one page of products plus the numbers the page needs
//   findFilterOptions(params)     -> { colours, sizes } for the Filters sidebar
//   listingUrl(params)            -> the link for a set of settings (pages, sort, chips, Clear all)
//   filterChips(params)           -> the active filters as chips, each with its remove link
const db = require('../db');
const { CATEGORIES } = require('../db/seed');

const PAGE_SIZE = 12;

// The sort menu: URL value -> label and ORDER BY. "featured" (the seed order) is the default.
// Every order ends with id, so products with the same price or name always come in the same order.
const SORTS = {
  featured: { label: 'Featured', orderBy: 'id ASC' },
  price_asc: { label: 'Price low to high', orderBy: 'price_cents ASC, id ASC' },
  price_desc: { label: 'Price high to low', orderBy: 'price_cents DESC, id ASC' },
  name_asc: { label: 'Name A-Z', orderBy: 'name COLLATE NOCASE ASC, id ASC' },
};

// Long searches are cut, so nobody can make one huge query.
const MAX_SEARCH_LENGTH = 100;

// A URL value as plain text. "?q=a&q=b" gives a list; we use the first one.
function text(value) {
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' ? value.trim() : '';
}

// "Electronics", "electronics" -> "Electronics". An unknown name is kept as typed: it matches
// nothing, so the page says "No products in this category".
function cleanCategory(value) {
  const name = text(value);
  return CATEGORIES.find((category) => category.toLowerCase() === name.toLowerCase()) || name;
}

// "2" -> 2. Anything that is not a whole number of 1 or more ("0", "-1", "abc", "1.5") -> 1.
// A page past the end is fixed later, in findProducts, once we know how many pages there are.
function cleanPage(value) {
  const page = text(value);
  return /^\d+$/.test(page) && Number(page) >= 1 ? Number(page) : 1;
}

// UI-4: a price box in dollars -> whole cents. "20", "19.99", "$5", ".99" are fine; "" means no limit.
// (The browser's number box accepts ".99" and sends it as typed, so a leading digit is optional.)
// Returns { cents } (null when empty) or { bad: true } for text, negatives or more than 2 decimals.
// Up to 9 digits before the point, so nobody can send a number too big to compare.
function parsePrice(value) {
  const price = text(value);
  if (price === '') return { cents: null };
  const match = price.match(/^\$?\s*(\d{1,9}(\.\d{1,2})?|\.\d{1,2})$/);
  if (!match) return { bad: true };
  // Math.round because 19.99 * 100 is 1998.9999... in JavaScript.
  return { cents: Math.round(Number(match[1]) * 100) };
}

const BAD_PRICE_HINT = 'Please enter a price like 20 or 19.99.';

// UI-4: a filter that can be ticked more than once ("?colour=Blue&colour=Black") -> ['Blue', 'Black'].
// Each value is trimmed; empty values and repeats are dropped.
function textList(value) {
  const values = Array.isArray(value) ? value : [value];
  const clean = values.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  return [...new Set(clean)];
}

// Sprint 3 rating filter: "4" means 4 stars & up. Only 1-4 make sense ("5 & up" is just 5).
function cleanRating(value) {
  const rating = text(value);
  return /^[1-4]$/.test(rating) ? Number(rating) : null;
}

function parseListingQuery(query = {}) {
  const sort = text(query.sort);

  // Price: a bad box is ignored with a message; min above max ignores both.
  const messages = [];
  const min = parsePrice(query.min);
  const max = parsePrice(query.max);
  if (min.bad) messages.push(`Minimum price ignored. ${BAD_PRICE_HINT}`);
  if (max.bad) messages.push(`Maximum price ignored. ${BAD_PRICE_HINT}`);
  let minCents = min.bad ? null : min.cents;
  let maxCents = max.bad ? null : max.cents;
  if (minCents !== null && maxCents !== null && minCents > maxCents) {
    messages.push('Minimum price is above maximum price, so the price filter was ignored.');
    minCents = null;
    maxCents = null;
  }

  return {
    q: text(query.q).slice(0, MAX_SEARCH_LENGTH),
    category: cleanCategory(query.category),
    sort: Object.hasOwn(SORTS, sort) ? sort : 'featured',
    page: cleanPage(query.page),
    min: minCents,
    max: maxCents,
    colours: textList(query.colour),
    sizes: textList(query.size),
    rating: cleanRating(query.rating),
    messages,
  };
}

// True when any UI-4 filter (price, colour, size, rating) is on.
function hasFilters({ min = null, max = null, colours = [], sizes = [], rating = null } = {}) {
  return min !== null || max !== null || colours.length > 0 || sizes.length > 0 || rating !== null;
}

// In LIKE, % and _ are wildcards. A backslash in front makes them plain characters,
// so searching for "100%" finds "100%" and not everything that starts with "100".
function escapeLike(word) {
  return word.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// Search: every word must appear (in any order) in the name, description, category or colour.
// SQLite's LIKE ignores capitals for English letters.
const SEARCH_COLUMNS = ['name', 'description', 'category', 'colour'];

// "IN (?, ?, ?)" with one ? per value.
function placeholders(values) {
  return `(${values.map(() => '?').join(', ')})`;
}

// The WHERE part shared by the count, the page and the filter options. Each setting adds one
// condition, joined with AND; the values only ever go in through ?, never into the SQL text.
function buildWhere({ q = '', category = '', min = null, max = null, colours = [], sizes = [], rating = null } = {}) {
  const conditions = [];
  const args = [];

  for (const word of q.split(/\s+/).filter(Boolean)) {
    const pattern = `%${escapeLike(word)}%`;
    conditions.push(`(${SEARCH_COLUMNS.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    for (let i = 0; i < SEARCH_COLUMNS.length; i += 1) args.push(pattern);
  }

  if (category) {
    conditions.push('category = ?');
    args.push(category);
  }

  // UI-4 filters. Price is inclusive. Inside one filter "IN" means "any of these" (Blue OR Black).
  if (min !== null) {
    conditions.push('price_cents >= ?');
    args.push(min);
  }
  if (max !== null) {
    conditions.push('price_cents <= ?');
    args.push(max);
  }
  if (colours.length) {
    conditions.push(`colour IN ${placeholders(colours)}`);
    args.push(...colours);
  }
  if (sizes.length) {
    conditions.push(`size IN ${placeholders(sizes)}`);
    args.push(...sizes);
  }
  // Sprint 3 rating filter: the average of every review of this product NAME (all colours/sizes),
  // the same number the cards show. Products with no reviews have no average, so they drop out.
  if (rating !== null) {
    conditions.push(`(SELECT AVG(r.rating) FROM reviews r JOIN products rp ON rp.id = r.product_id
                      WHERE rp.name = products.name) >= ?`);
    args.push(rating);
  }

  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', args };
}

function buildProductQuery(params = {}) {
  const { where, args } = buildWhere(params);
  const orderBy = (SORTS[params.sort] || SORTS.featured).orderBy;
  return {
    // The caller adds the two LIMIT / OFFSET values after args.
    // REP-3: each card also gets the average rating of every colour/size with the same name.
    sql: `SELECT id, name, category, price_cents, colour, size, stock,
          (SELECT ROUND(AVG(r.rating), 1) FROM reviews r JOIN products rp ON rp.id = r.product_id
            WHERE rp.name = products.name) AS avg_rating,
          (SELECT COUNT(*) FROM reviews r JOIN products rp ON rp.id = r.product_id
            WHERE rp.name = products.name) AS review_count FROM products ${where}
          ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    countSql: `SELECT COUNT(*) AS total FROM products ${where}`,
    args,
  };
}

// One page of results. A page past the end shows the last page.
function findProducts(params) {
  const { sql, countSql, args } = buildProductQuery(params);
  const total = db.prepare(countSql).get(...args).total;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page || 1, totalPages);
  const offset = (page - 1) * PAGE_SIZE;
  const products = db.prepare(sql).all(...args, PAGE_SIZE, offset);
  return {
    products,
    total,
    page,
    totalPages,
    first: offset + 1,                 // "Showing 13-23 of 23"
    last: offset + products.length,
  };
}

// How many products the search and category alone find (no filters). When it is 0, the page says
// the search found nothing instead of blaming the filters.
function countProducts({ q = '', category = '' } = {}) {
  const { where, args } = buildWhere({ q, category });
  return db.prepare(`SELECT COUNT(*) AS total FROM products ${where}`).get(...args).total;
}

// UI-4: the colours and sizes to offer in the Filters sidebar. Only the search and the category
// count, not the filters, so ticking Blue does not make the other colours disappear.
// Colours A-Z; sizes in clothing order (XS ... XXL), then any others (like shoe size 9).
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

function distinctValues(column, where, args) {
  const notEmpty = `${column} IS NOT NULL AND ${column} <> ''`;
  const sql = `SELECT DISTINCT ${column} AS value FROM products
               ${where ? `${where} AND ${notEmpty}` : `WHERE ${notEmpty}`} ORDER BY ${column}`;
  return db.prepare(sql).all(...args).map((row) => row.value);
}

function sizeRank(size) {
  const rank = SIZE_ORDER.indexOf(size);
  return rank === -1 ? SIZE_ORDER.length : rank;
}

function findFilterOptions({ q = '', category = '' } = {}) {
  const { where, args } = buildWhere({ q, category });
  const sizes = distinctValues('size', where, args);
  // sort keeps equal ranks in their A-Z order, so the "other" sizes stay sorted.
  sizes.sort((a, b) => sizeRank(a) - sizeRank(b));
  return { colours: distinctValues('colour', where, args), sizes };
}

// 1000 -> "10", 1999 -> "19.99", 950 -> "9.50": a price for a URL or a chip.
function dollars(cents) {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

// Every setting that is not the default, as [name, value] pairs in URL order.
// The sort form uses it for its hidden fields; listingUrl turns it into a link.
function listingParams({ q, category, sort, page, min = null, max = null, colours = [], sizes = [], rating = null }) {
  const pairs = [];
  if (q) pairs.push(['q', q]);
  if (category) pairs.push(['category', category]);
  if (sort && sort !== 'featured') pairs.push(['sort', sort]);
  if (min !== null) pairs.push(['min', dollars(min)]);
  if (max !== null) pairs.push(['max', dollars(max)]);
  for (const colour of colours) pairs.push(['colour', colour]);
  for (const size of sizes) pairs.push(['size', size]);
  if (rating !== null) pairs.push(['rating', String(rating)]);
  if (page && page > 1) pairs.push(['page', String(page)]);
  return pairs;
}

// The listing URL for a set of settings, leaving out the defaults:
// { q: 'shirt', sort: 'price_asc', colours: ['Blue'], page: 2 }
//   -> "/products?q=shirt&sort=price_asc&colour=Blue&page=2"
function listingUrl(settings) {
  const search = new URLSearchParams(listingParams(settings)).toString();
  return search ? `/products?${search}` : '/products';
}

// Clear all: the same search, category and sort with no filters (Lucas, Q1).
function clearFiltersUrl({ q, category, sort }) {
  return listingUrl({ q, category, sort });
}

// The active filters as chips: [{ text: 'Black', removeUrl }]. Each link is the current URL minus
// that one filter, back on page 1. Order: price, colours, sizes, rating.
function filterChips(settings) {
  const without = (changes) => listingUrl({ ...settings, ...changes, page: 1 });
  const chips = [];
  const { min, max } = settings;
  if (min !== null && max !== null) {
    chips.push({ text: `$${dollars(min)}-$${dollars(max)}`, removeUrl: without({ min: null, max: null }) });
  } else if (min !== null) {
    chips.push({ text: `From $${dollars(min)}`, removeUrl: without({ min: null }) });
  } else if (max !== null) {
    chips.push({ text: `Up to $${dollars(max)}`, removeUrl: without({ max: null }) });
  }
  for (const colour of settings.colours) {
    chips.push({ text: colour, removeUrl: without({ colours: settings.colours.filter((c) => c !== colour) }) });
  }
  for (const size of settings.sizes) {
    chips.push({ text: `Size ${size}`, removeUrl: without({ sizes: settings.sizes.filter((s) => s !== size) }) });
  }
  if (settings.rating !== null && settings.rating !== undefined) {
    chips.push({ text: `${settings.rating}+ stars`, removeUrl: without({ rating: null }) });
  }
  return chips;
}

// ---------- Single products (S1 home, S3 product page) ----------

// The first products in stock, in the seed order: the "Featured Products" on the home page.
function featuredProducts(limit = 8) {
  return db
    .prepare(
      `SELECT id, name, category, price_cents, colour, size, stock,
          (SELECT ROUND(AVG(r.rating), 1) FROM reviews r JOIN products rp ON rp.id = r.product_id
            WHERE rp.name = products.name) AS avg_rating,
          (SELECT COUNT(*) FROM reviews r JOIN products rp ON rp.id = r.product_id
            WHERE rp.name = products.name) AS review_count FROM products
       WHERE stock > 0 ORDER BY id LIMIT ?`,
    )
    .all(limit);
}

function findProductById(id) {
  return db
    .prepare('SELECT id, name, description, category, price_cents, colour, size, stock FROM products WHERE id = ?')
    .get(id);
}

// Every row with the same name (this one included): the colour buttons on the product page.
function variantsOf(product) {
  return db.prepare('SELECT id, colour, size FROM products WHERE name = ? ORDER BY id').all(product.name);
}

module.exports = {
  CATEGORIES,
  PAGE_SIZE,
  SORTS,
  parseListingQuery,
  buildProductQuery,
  findProducts,
  countProducts,
  findFilterOptions,
  hasFilters,
  dollars,
  listingParams,
  listingUrl,
  clearFiltersUrl,
  filterChips,
  featuredProducts,
  findProductById,
  variantsOf,
};
