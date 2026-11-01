// Simple pages: the home page placeholder and the footer pages.
const express = require('express');

const router = express.Router();

// Placeholder home page. Lexi's S1 home (UI-3) replaces this route.
router.get('/', (req, res) => {
  res.render('home', { title: 'Home' });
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
