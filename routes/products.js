// UI-3 Search / Browse: the product listing (S2) and the product page (S3).
// The query building lives in lib/catalog.js; these routes only pick what the page shows.
const express = require('express');
const catalog = require('../lib/catalog');

const router = express.Router();

// GET /products?q=shirt&category=Clothing&sort=price_asc&page=2
router.get('/products', (req, res) => {
  const settings = catalog.parseListingQuery(req.query);
  const result = catalog.findProducts(settings);

  // Heading and last breadcrumb: the category, else "Search results", else "All products".
  let heading = 'All products';
  let crumb = 'All products';
  if (settings.category) {
    heading = settings.category;
    crumb = settings.category;
  } else if (settings.q) {
    heading = 'Search results';
    crumb = 'Search';
  }

  // The header shows the search words again and marks the category in the category bar.
  res.locals.searchWords = settings.q;
  res.locals.currentCategory = settings.category;

  const pageUrl = (page) => catalog.listingUrl({ ...settings, page });
  res.render('products', {
    title: settings.q ? `Search results for "${settings.q}"` : heading,
    heading,
    crumb,
    settings,
    ...result,
    sorts: catalog.SORTS,
    pageUrl,
  });
});

// GET /products/5 - only whole numbers; anything else falls through to the 404 page.
router.get('/products/:id', (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const product = catalog.findProductById(Number(req.params.id));
  if (!product) return next();

  res.render('product', {
    title: product.name,
    product,
    variants: catalog.variantsOf(product),
  });
});

module.exports = router;
