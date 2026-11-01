// UI-3 Search / Browse: turns the listing URL (/products?q=...&category=...&sort=...&page=...)
// into a database query, in one place.
//
//   parseListingQuery(req.query)  -> { q, category, sort, page }   (clean values, never throws)
//   buildProductQuery(params)     -> { sql, countSql, args }       (SQL with ? placeholders only)
//   findProducts(params)          -> one page of products plus the numbers the page needs
//
// UI-4 (filters) adds price, colour and size here: a new field in parseListingQuery and one more
// "conditions.push(...)" in buildProductQuery. Nothing else has to change.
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

function parseListingQuery(query = {}) {
  const sort = text(query.sort);
  return {
    q: text(query.q).slice(0, MAX_SEARCH_LENGTH),
    category: cleanCategory(query.category),
    sort: Object.hasOwn(SORTS, sort) ? sort : 'featured',
    page: cleanPage(query.page),
  };
}

// In LIKE, % and _ are wildcards. A backslash in front makes them plain characters,
// so searching for "100%" finds "100%" and not everything that starts with "100".
function escapeLike(word) {
  return word.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// Search: every word must appear (in any order) in the name, description, category or colour.
// SQLite's LIKE ignores capitals for English letters.
const SEARCH_COLUMNS = ['name', 'description', 'category', 'colour'];

function buildProductQuery({ q = '', category = '', sort = 'featured' } = {}) {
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

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderBy = (SORTS[sort] || SORTS.featured).orderBy;
  return {
    // The caller adds the two LIMIT / OFFSET values after args.
    sql: `SELECT id, name, category, price_cents, colour, size, stock FROM products ${where}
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

// The listing URL for a set of settings, leaving out the defaults:
// { q: 'shirt', sort: 'price_asc', page: 2 } -> "/products?q=shirt&sort=price_asc&page=2"
function listingUrl({ q, category, sort, page }) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (category) params.set('category', category);
  if (sort && sort !== 'featured') params.set('sort', sort);
  if (page && page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `/products?${search}` : '/products';
}

// ---------- Single products (S1 home, S3 product page) ----------

// The first products in stock, in the seed order: the "Featured Products" on the home page.
function featuredProducts(limit = 8) {
  return db
    .prepare(
      `SELECT id, name, category, price_cents, colour, size, stock FROM products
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
  listingUrl,
  featuredProducts,
  findProductById,
  variantsOf,
};
