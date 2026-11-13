// UI-3 Search / Browse: the product listing (S2) and the product page (S3).
// UI-4 Filters: the Filters sidebar, chips and Clear all on the same listing.
// The query building lives in lib/catalog.js; these routes only pick what the page shows.
const express = require('express');
const wishlist = require('../lib/wishlist');
const reviews = require('../lib/reviews');
const { addFlash } = require('../lib/flash');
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

// S3 Product Detail. REP-3 adds the reviews: the list, the average, and the "Write a review" form
// (review = the values and errors after a failed submit, so the form can show them).
function renderProductPage(req, res, product, status = 200, review = { values: {}, errors: {} }) {
  res.status(status).render('product', {
    title: product.name,
    product,
    variants: catalog.variantsOf(product),
    // UI-5: the wishlist button shows "Saved" when this customer already saved it.
    inWishlist: req.user ? wishlist.isSaved(req.user.id, product.id) : false,
    reviews: reviews.listReviews(product.name),
    rating: reviews.ratingSummary(product.name),
    alreadyReviewed: req.user ? reviews.hasReviewed(req.user.id, product.name) : false,
    review,
  });
}

// The product for /products/:id, or undefined (only whole numbers are product ids).
function productFromUrl(req) {
  if (!/^\d+$/.test(req.params.id)) return undefined;
  return catalog.findProductById(Number(req.params.id));
}

// GET /products/5 - anything that is not a real product falls through to the 404 page.
router.get('/products/:id', (req, res, next) => {
  const product = productFromUrl(req);
  if (!product) return next();
  renderProductPage(req, res, product);
});

// REP-3: "Submit review". Only logged-in customers, one review per product.
router.post('/products/:id/reviews', (req, res, next) => {
  const product = productFromUrl(req);
  if (!product) return next();
  if (!req.user) {
    addFlash(req, 'warning', 'Please log in to write a review.');
    return res.redirect('/account');
  }
  if (reviews.hasReviewed(req.user.id, product.name)) {
    addFlash(req, 'warning', 'You have already reviewed this product.');
    return res.redirect(`/products/${product.id}#reviews`);
  }

  const { values, errors } = reviews.validateReview(req.body || {});
  if (Object.keys(errors).length > 0) {
    return renderProductPage(req, res, product, 400, { values, errors });
  }
  reviews.addReview(req.user.id, product.id, values);
  addFlash(req, 'success', 'Thanks! Your review has been published.');
  res.redirect(`/products/${product.id}#reviews`);
});

module.exports = router;
