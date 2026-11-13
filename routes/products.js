// UI-3 Search / Browse: the product listing (S2) and the product page (S3).
// UI-4 Filters: the Filters sidebar, chips and Clear all on the same listing.
// The query building lives in lib/catalog.js; these routes only pick what the page shows.
const express = require('express');
const wishlist = require('../lib/wishlist');
const catalog = require('../lib/catalog');

const router = express.Router();

// GET /products?q=shirt&category=Clothing&sort=price_asc&page=2
//   UI-4 filters: &min=10&max=50&colour=Blue&colour=Black&size=M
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
    // UI-4
    // Nothing found: only blame the filters when the search and category alone find something.
    filtersEmptiedIt: result.total === 0 && catalog.hasFilters(settings) && catalog.countProducts(settings) > 0,
    options: catalog.findFilterOptions(settings),
    chips: catalog.filterChips(settings),
    clearUrl: catalog.clearFiltersUrl(settings),
    // The sort form keeps everything but the sort itself and the page.
    sortHiddenFields: catalog.listingParams({ ...settings, sort: 'featured', page: 1 }),
    dollars: catalog.dollars,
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
    // UI-5: the wishlist button shows "Saved" when this customer already saved it.
    inWishlist: req.user ? wishlist.isSaved(req.user.id, product.id) : false,
  });
});

module.exports = router;
