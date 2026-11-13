// UI-5 Wishlist: products a logged-in customer saved to buy later (S9).
// Guests have no wishlist; the routes ask them to log in first.
const db = require('../db');

function isSaved(userId, productId) {
  return Boolean(
    db.prepare('SELECT 1 FROM wishlist_items WHERE user_id = ? AND product_id = ?').get(userId, productId),
  );
}

// INSERT OR IGNORE: saving a product that is already saved changes nothing.
function addItem(userId, productId) {
  db.prepare('INSERT OR IGNORE INTO wishlist_items (user_id, product_id) VALUES (?, ?)').run(userId, productId);
}

function removeItem(userId, productId) {
  db.prepare('DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?').run(userId, productId);
}

// Everything S9 shows, newest first. stock is today's stock, so a product that sold out
// after it was saved shows as "Out of stock".
function listItems(userId) {
  return db
    .prepare(
      `SELECT p.id, p.name, p.colour, p.size, p.price_cents, p.stock, w.added_at
       FROM wishlist_items w JOIN products p ON p.id = w.product_id
       WHERE w.user_id = ? ORDER BY w.added_at DESC, w.id DESC`,
    )
    .all(userId);
}

module.exports = { isSaved, addItem, removeItem, listItems };
