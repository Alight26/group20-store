// REP-2 Sales Report (S10): the numbers a manager sees for a date range.
//
//   parseRange(query, now)  -> { range, from, to, label, error }  which days to report on
//   salesReport(from, to)   -> { orderCount, revenueCents, unitsSold, averageOrderCents,
//                                topProducts, categories }
//   reportCsv(report, range) -> the same numbers as a CSV file
//
// Revenue means PRODUCT sales: what customers paid for the items (order_items price x quantity),
// before shipping and tax. Shipping and tax are not the store's sales, and using the item lines
// everywhere means the total, the top products and the categories always add up to the same number.
// Every order counts (there are no cancelled orders in this store).
const db = require('../db');

// Lucas's ruling (2026-11-27): presets plus a custom from-to. 'today', '7' and '30' count today too.
const PRESETS = {
  today: { label: 'Today', days: 1 },
  7: { label: 'Last 7 days', days: 7 },
  30: { label: 'Last 30 days', days: 30 },
};
const DEFAULT_RANGE = '30';
const TOP_PRODUCTS = 5;

// Dates are the store's local days (the computer the app runs on). SQLite stores created_at in
// UTC as "YYYY-MM-DD HH:MM:SS", so a local day is turned into that form before comparing.
function toDbTime(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

// "2020-03-10" -> midnight at the start of that local day, or null if it is not a real date.
function localDay(text) {
  const match = typeof text === 'string' && text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  // new Date(2020, 1, 30) quietly becomes March 1, so check it is the day that was asked for.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const startOfDay = (date) => addDays(date, 0);
// "2020-03-10" in local time, for the date fields.
const dayText = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const showDay = (date) => date.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });

function text(value) {
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' ? value.trim() : '';
}

// The range a manager asked for. from = first day, to = last day (both included).
// A bad custom range shows an error and the default (last 30 days) instead.
function parseRange(query = {}, now = new Date()) {
  const asked = text(query.range);
  const today = startOfDay(now);
  let error = null;

  if (asked === 'custom') {
    const from = localDay(text(query.from));
    const to = localDay(text(query.to));
    if (!from || !to) error = 'Enter real dates for both From and To (for example 2026-11-01).';
    else if (from > to) error = 'The start date must be on or before the end date.';
    else return { range: 'custom', from, to, label: `${showDay(from)} to ${showDay(to)}`, error: null };
  }

  const range = Object.hasOwn(PRESETS, asked) ? asked : DEFAULT_RANGE;
  const preset = PRESETS[range];
  const presetFrom = addDays(today, 1 - preset.days);

  // The From and To fields always show the current range. If the manager typed new dates there
  // but left the menu on a preset, they clearly meant those dates, so use them.
  if (!error && asked !== 'custom' && (text(query.from) || text(query.to))) {
    const changed = text(query.from) !== dayText(presetFrom) || text(query.to) !== dayText(today);
    if (changed) return parseRange({ range: 'custom', from: query.from, to: query.to }, now);
  }
  return { range, from: presetFrom, to: today, label: preset.label, error };
}

function salesReport(from, to) {
  // From the start of the first day up to (not including) the start of the day after the last.
  const args = [toDbTime(from), toDbTime(addDays(to, 1))];
  const inRange = 'o.created_at >= ? AND o.created_at < ?';

  const totals = db
    .prepare(
      `SELECT COUNT(DISTINCT o.id) AS orderCount,
              COALESCE(SUM(i.price_cents * i.quantity), 0) AS revenueCents,
              COALESCE(SUM(i.quantity), 0) AS unitsSold
       FROM orders o JOIN order_items i ON i.order_id = o.id
       WHERE ${inRange}`,
    )
    .get(...args);

  // Grouped by product name, like reviews: every colour/size of the Cotton T-Shirt is one line.
  const topProducts = db
    .prepare(
      `SELECT p.name, SUM(i.quantity) AS units, SUM(i.price_cents * i.quantity) AS revenueCents
       FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
       WHERE ${inRange}
       GROUP BY p.name ORDER BY units DESC, revenueCents DESC, p.name LIMIT ?`,
    )
    .all(...args, TOP_PRODUCTS);

  const categories = db
    .prepare(
      `SELECT p.category, SUM(i.price_cents * i.quantity) AS revenueCents
       FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
       WHERE ${inRange}
       GROUP BY p.category ORDER BY revenueCents DESC, p.category`,
    )
    .all(...args)
    .map((row) => ({ ...row, percent: Math.round((row.revenueCents / totals.revenueCents) * 100) }));

  return {
    ...totals,
    averageOrderCents: totals.orderCount ? Math.round(totals.revenueCents / totals.orderCount) : null,
    topProducts,
    categories,
  };
}

// Money in a CSV is a plain number ("155.00") so spreadsheets can add it up.
const csvMoney = (cents) => (cents / 100).toFixed(2);
// Product names could contain commas or quotes; quote every text cell that needs it.
const csvText = (value) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

function reportCsv(report, range) {
  const lines = [
    `Group 20 Store sales report,${dayText(range.from)} to ${dayText(range.to)}`,
    '',
    `Orders,${report.orderCount}`,
    `Revenue,${csvMoney(report.revenueCents)}`,
    `Units sold,${report.unitsSold}`,
    `Average order,${report.averageOrderCents === null ? '' : csvMoney(report.averageOrderCents)}`,
    '',
    'Top product,Units,Revenue',
    ...report.topProducts.map((p) => `${csvText(p.name)},${p.units},${csvMoney(p.revenueCents)}`),
    '',
    'Category,Revenue',
    ...report.categories.map((c) => `${csvText(c.category)},${csvMoney(c.revenueCents)}`),
  ];
  return `${lines.join('\n')}\n`;
}

module.exports = { PRESETS, parseRange, salesReport, reportCsv, toDbTime, localDay, dayText, showDay };
