// REP-1 Order Tracking: a customer's order list, the status timeline on S6, and changing a status.
//
// The five statuses, in order (the same list as the CHECK rule on orders.status):
//   Placed -> Processing -> Shipped -> Out for Delivery -> Delivered
// Sprint 2 has no manager screen yet (REP-4 / Sprint 3), so the store moves an order on with
// `npm run order-status -- <order number> <status>` (scripts/set-order-status.js).
const db = require('../db');

const STATUSES = ['Placed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered'];

// Standard (3-5 days) and Express (1-2 days) from S5: the estimate uses the longer end.
const DELIVERY_DAYS = { standard: 5, express: 2 };

// SQLite stores UTC as "YYYY-MM-DD HH:MM:SS".
const toDate = (text) => new Date(text.replace(' ', 'T') + 'Z');

// Every order of one account, newest first, with how many items it has (for "My Orders").
function listOrdersForUser(userId) {
  return db
    .prepare(
      `SELECT o.id, o.status, o.total_cents, o.created_at,
              (SELECT SUM(quantity) FROM order_items WHERE order_id = o.id) AS item_count
       FROM orders o WHERE o.user_id = ? ORDER BY o.created_at DESC, o.id DESC`,
    )
    .all(userId);
}

// The S6 timeline: one step per status. done = the order has reached it; at = when (or null).
function timeline(order) {
  const reachedIndex = STATUSES.indexOf(order.status);
  const history = db
    .prepare('SELECT status, changed_at FROM order_status_history WHERE order_id = ? ORDER BY id')
    .all(order.id);
  return STATUSES.map((status, index) => {
    let at = null;
    if (status === 'Placed') at = order.created_at;
    else {
      // The latest time it reached this status (a status set twice keeps the newest time).
      const rows = history.filter((row) => row.status === status);
      if (rows.length) at = rows[rows.length - 1].changed_at;
    }
    return { status, done: index <= reachedIndex, current: index === reachedIndex, at: index <= reachedIndex ? at : null };
  });
}

// "Estimated delivery: Wed, Nov 18, 2026", or the delivered date once it has arrived.
function deliveryDate(order) {
  if (order.status === 'Delivered') {
    const delivered = timeline(order).find((step) => step.status === 'Delivered');
    return { delivered: true, date: toDate(delivered.at || order.created_at) };
  }
  const date = toDate(order.created_at);
  date.setUTCDate(date.getUTCDate() + DELIVERY_DAYS[order.shipping_method]);
  return { delivered: false, date };
}

// Moves an order to a status. Returns an error message, or null when it worked.
function setStatus(orderId, status) {
  if (!STATUSES.includes(status)) return `Unknown status "${status}". Use one of: ${STATUSES.join(', ')}.`;
  const order = db.prepare('SELECT id FROM orders WHERE id = ?').get(orderId);
  if (!order) return `There is no order ${orderId}.`;
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
  if (status !== 'Placed') {
    db.prepare('INSERT INTO order_status_history (order_id, status) VALUES (?, ?)').run(orderId, status);
  }
  return null;
}

module.exports = { STATUSES, listOrdersForUser, timeline, deliveryDate, setStatus, toDate };
