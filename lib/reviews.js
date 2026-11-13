// REP-3 Product Reviews: read and write reviews, and the average rating.
//
// Products come in several rows (one per colour + size), but customers review "the Cotton T-Shirt",
// not "the Blue M one". So every query here works on the product NAME: the product page and the
// product cards show the reviews of all rows with that name, and a customer can write one review
// per product name. Reviews are published straight away (no moderation in Sprint 2).
const db = require('../db');

const BODY_MIN = 10;
const BODY_MAX = 1000;

// Form values arrive as strings; anything else (missing, or an array) counts as blank.
const text = (value) => (typeof value === 'string' ? value : '');

// Returns { values: { rating, body }, errors: { field: message } }. No errors = the review is fine.
function validateReview(body = {}) {
  const ratingText = text(body.rating).trim();
  const reviewText = text(body.body).trim();
  const errors = {};

  const rating = /^[1-5]$/.test(ratingText) ? Number(ratingText) : null;
  if (!rating) errors.rating = 'Please choose a rating from 1 to 5 stars.';

  if (!reviewText) errors.body = 'Please write a few words about the product.';
  else if (reviewText.length < BODY_MIN) errors.body = `Please write at least ${BODY_MIN} characters.`;
  else if (reviewText.length > BODY_MAX) errors.body = `Please keep your review under ${BODY_MAX} characters.`;

  return { values: { rating: rating || '', body: reviewText }, errors };
}

// Every review of this product name, newest first, with the reviewer shown as "Ada L.".
function listReviews(productName) {
  return db
    .prepare(
      `SELECT r.id, r.rating, r.body, r.created_at, u.first_name, u.last_name
       FROM reviews r
       JOIN products p ON p.id = r.product_id
       JOIN users u ON u.id = r.user_id
       WHERE p.name = ?
       ORDER BY r.created_at DESC, r.id DESC`,
    )
    .all(productName)
    .map((row) => ({
      id: row.id,
      rating: row.rating,
      body: row.body,
      createdAt: row.created_at,
      reviewer: `${row.first_name} ${row.last_name.charAt(0)}.`,
    }));
}

// { average: 4.5, count: 2 }, or { average: null, count: 0 } when there are no reviews yet.
// The average is rounded to one decimal, the way it is shown.
function ratingSummary(productName) {
  const row = db
    .prepare(
      `SELECT AVG(r.rating) AS average, COUNT(*) AS count
       FROM reviews r JOIN products p ON p.id = r.product_id
       WHERE p.name = ?`,
    )
    .get(productName);
  return { average: row.count ? Math.round(row.average * 10) / 10 : null, count: row.count };
}

function hasReviewed(userId, productName) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM reviews r JOIN products p ON p.id = r.product_id
         WHERE r.user_id = ? AND p.name = ?`,
      )
      .get(userId, productName),
  );
}

function addReview(userId, productId, { rating, body }) {
  db.prepare('INSERT INTO reviews (product_id, user_id, rating, body) VALUES (?, ?, ?, ?)').run(
    productId,
    userId,
    rating,
    body,
  );
}

module.exports = { validateReview, listReviews, ratingSummary, hasReviewed, addReview, BODY_MAX };
