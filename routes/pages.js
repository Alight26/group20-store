// Simple pages: the home page placeholder and the footer pages.
const express = require('express');
const db = require('../db');

const router = express.Router();

// Placeholder home page. Lexi's S1 home (UI-3) replaces this route.
// TEMPORARY (UI-1): it lists every product with Add to cart, so the cart can be used and
// demoed before the real listing pages exist.
router.get('/', (req, res) => {
  const products = db
    .prepare('SELECT id, name, category, price_cents, colour, size, stock FROM products ORDER BY id')
    .all();
  res.render('home', { title: 'Home', products });
});

// Footer pages. Real Privacy Policy and Terms text comes in a later sprint.
const PLACEHOLDER_PAGES = {
  '/privacy': 'Privacy Policy',
  '/terms': 'Terms',
  '/contact': 'Contact',
};

for (const [path, title] of Object.entries(PLACEHOLDER_PAGES)) {
  router.get(path, (req, res) => {
    res.render('placeholder', { title, message: 'This page is coming soon.' });
  });
}

module.exports = router;
