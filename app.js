// Builds the Express app. server.js starts it; tests start it on a free port.
// Each feature has its own file in routes/ so the team can work in parallel.
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const { loadCurrentUser } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const pageRoutes = require('./routes/pages');
const cartRoutes = require('./routes/cart');
const productRoutes = require('./routes/products');
const checkoutRoutes = require('./routes/checkout');
const wishlistRoutes = require('./routes/wishlist');
const managerRoutes = require('./routes/manager');
const { countLines, productLabel } = require('./lib/cart');
const { formatPrice } = require('./lib/money');
const { CATEGORIES } = require('./lib/catalog');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
if (IS_PRODUCTION && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set when NODE_ENV=production');
}

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
// formatPrice(7999) -> "$79.99", usable in every view.
app.locals.formatPrice = formatPrice;
// productLabel(product) -> "Cotton T-Shirt (Blue, M)", used by the Add to cart button.
app.locals.productLabel = productLabel;
// The 7 categories (from db/seed.js), for the category bar and the home page tiles.
app.locals.categories = CATEGORIES;

// Static files (CSS) are served before the session so they never touch it.
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));

// The session (memory store) holds one-time flash messages and the guest cart.
// Log-in itself is the JWT cookie, not the session.
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-only-session-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: IS_PRODUCTION },
  }),
);

// Flash messages (lib/flash.js) are shown on the next page only, then removed.
// Only a GET (a page being shown) takes them. A form POST just redirects, so if it took them, a
// message from an earlier POST would be lost when two forms are sent before the next page loads.
app.use((req, res, next) => {
  res.locals.flash = [];
  if (req.method === 'GET') {
    res.locals.flash = req.session.flash || [];
    delete req.session.flash;
  }
  next();
});

app.use(loadCurrentUser);

// The header's "Cart (N)": the number of lines in this shopper's cart (guest or logged in).
app.use((req, res, next) => {
  res.locals.cartCount = countLines(req);
  next();
});

// Lets the header underline the current nav link. The product listing (UI-3) fills in the
// search words (kept in the search box) and the current category (marked in the category bar).
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.searchWords = '';
  res.locals.currentCategory = '';
  next();
});

app.use(pageRoutes);
app.use(authRoutes);
app.use(cartRoutes);
app.use(productRoutes);
app.use(checkoutRoutes);
app.use(wishlistRoutes);
app.use(managerRoutes);
// New feature routes go here (see README, Adding a feature).

app.use((req, res) => {
  res.status(404).render('placeholder', {
    title: 'Page not found',
    message: 'Sorry, we could not find that page.',
  });
});

// Last stop for unexpected errors: log it on the server, show a plain message to the customer.
// An error can happen before the middleware above has run (for example the body parser rejecting
// a form that is too large), so give the header safe defaults here.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Errors from Express's own helpers carry a status (413 too large, 415 bad charset); keep it.
  const status = err.status >= 400 && err.status < 600 ? err.status : 500;
  const isCustomerError = status < 500;

  // Never log the whole error object: the body parser attaches the raw form (with the password) to it.
  // A 4xx gets one short line; a 5xx is a bug, so it also gets the stack trace.
  if (isCustomerError) console.error(`${status} ${req.method} ${req.path}: ${err.message}`);
  else console.error(`${status} ${req.method} ${req.path}:`, err.stack || err.message);

  res.locals.currentPath = req.path;
  res.locals.user = res.locals.user || null;
  res.locals.flash = res.locals.flash || [];
  res.locals.cartCount = res.locals.cartCount || 0;
  res.locals.searchWords = res.locals.searchWords || '';
  res.locals.currentCategory = res.locals.currentCategory || '';
  res.status(status).render('placeholder', {
    title: 'Something went wrong',
    // Trying again will not fix a form the server refused, so ask the customer to check it instead.
    message: isCustomerError
      ? 'That form could not be sent. Please check what you entered and try again.'
      : 'Please try again in a moment.',
  });
});

module.exports = app;
