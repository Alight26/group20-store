// Simple pages: the S1 home page and the footer pages.
const express = require('express');
const { featuredProducts } = require('../lib/catalog');

const router = express.Router();

// UI-3: S1 home. Featured Products = the first 8 products in stock; "View all" opens the listing.
router.get('/', (req, res) => {
  res.render('home', { title: 'Home', products: featuredProducts(8) });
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
