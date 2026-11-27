// REP-4 Inventory: stock levels for the manager's S11 page, and restocking.
// Stock lives in one place, products.stock, so what the manager sees is always what customers
// see on the product page (S3) and what checkout (UI-2) lowers when an order is placed.
//
//   stockStatus(stock)          -> { key: 'out' | 'low' | 'ok', label }
//   parseInventoryQuery(query)  -> { q, category, status }   (clean values, never throws)
//   findInventory(filters)      -> product rows with their status, for the table
//   inventorySummary()          -> { total, low, out }       for the summary tiles
//   parseRestockQuantity(value) -> a whole number 1-1000, or null
//   restockProduct(id, qty)     -> the product after the restock, or undefined if it does not exist
const db = require('../db');
const { CATEGORIES } = require('../db/seed');

// Lucas's ruling (2026-11-27): 5 or fewer left is "low"; 0 is "out of stock".
const LOW_STOCK_LIMIT = 5;
const MAX_RESTOCK = 1000;

const STATUSES = {
  out: 'Out of stock',
  low: 'Low',
  ok: 'OK',
};

function stockStatus(stock) {
  if (stock <= 0) return { key: 'out', label: STATUSES.out };
  if (stock <= LOW_STOCK_LIMIT) return { key: 'low', label: STATUSES.low };
  return { key: 'ok', label: STATUSES.ok };
}

// A URL value as plain text. "?q=a&q=b" gives a list; we use the first one.
function text(value) {
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' ? value.trim() : '';
}

// Unknown categories or statuses are ignored (shown as "All"), so a bad link never breaks the page.
function parseInventoryQuery(query = {}) {
  const q = text(query.q).slice(0, 100);
  const categoryText = text(query.category).toLowerCase();
  const category = CATEGORIES.find((name) => name.toLowerCase() === categoryText) || '';
  const status = Object.hasOwn(STATUSES, text(query.status)) ? text(query.status) : '';
  return { q, category, status };
}

function findInventory({ q = '', category = '', status = '' } = {}) {
  const where = [];
  const args = [];
  if (q) {
    // The search words are data, never part of the SQL. % and _ are escaped so they match themselves.
    where.push("name LIKE ? ESCAPE '\\'");
    args.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  if (category) {
    where.push('category = ?');
    args.push(category);
  }
  if (status === 'out') where.push('stock <= 0');
  if (status === 'low') {
    where.push('stock BETWEEN 1 AND ?');
    args.push(LOW_STOCK_LIMIT);
  }
  if (status === 'ok') {
    where.push('stock > ?');
    args.push(LOW_STOCK_LIMIT);
  }
  const sql =
    'SELECT id, name, category, price_cents, colour, size, stock FROM products' +
    (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
    ' ORDER BY id';
  return db.prepare(sql).all(...args).map((row) => ({ ...row, status: stockStatus(row.stock) }));
}

function inventorySummary() {
  return db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(stock BETWEEN 1 AND ?), 0) AS low,
              COALESCE(SUM(stock <= 0), 0) AS out
       FROM products`,
    )
    .get(LOW_STOCK_LIMIT);
}

// Only plain whole numbers: "2.5", "1e3", " 5x" and negatives are refused.
function parseRestockQuantity(value) {
  const raw = text(value);
  if (!/^\d+$/.test(raw)) return null;
  const quantity = Number(raw);
  return quantity >= 1 && quantity <= MAX_RESTOCK ? quantity : null;
}

// Adds to the stock in the database (stock = stock + quantity) instead of writing a number the
// page showed earlier, so a sale made while the manager had the page open is never undone.
function restockProduct(productId, quantity) {
  const result = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(quantity, productId);
  if (result.changes === 0) return undefined;
  return db.prepare('SELECT id, name, colour, size, stock FROM products WHERE id = ?').get(productId);
}

module.exports = {
  LOW_STOCK_LIMIT,
  MAX_RESTOCK,
  STATUSES,
  stockStatus,
  parseInventoryQuery,
  findInventory,
  inventorySummary,
  parseRestockQuantity,
  restockProduct,
};
