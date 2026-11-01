// UI-1: the cart page (S4) and the forms that change the cart.
// The cart rules themselves live in lib/cart.js; these routes only read the form and redirect.
const express = require('express');
const cart = require('../lib/cart');
const { addFlash } = require('../lib/flash');

const router = express.Router();

// Where to go after "Add to cart": back to the page the button was on, so the customer keeps
// shopping. Only a page on this site - anything else (or no Referer header) goes to the cart.
function pageToReturnTo(req) {
  const referer = req.get('referer');
  if (!referer) return '/cart';
  try {
    const url = new URL(referer);
    const path = url.pathname + url.search;
    // "//other.site/..." would leave this site even though it starts with "/".
    if (url.host !== req.get('host') || path.startsWith('//')) return '/cart';
    return path;
  } catch {
    return '/cart';
  }
}

function flashIfAny(req, message) {
  if (message) addFlash(req, message.type, message.text);
}

router.get('/cart', (req, res) => {
  const view = cart.getCartView(req);
  // The page itself may have changed the cart (stock rules), so recount and add its messages.
  res.locals.cartCount = view.lines.length;
  res.locals.flash = [...res.locals.flash, ...view.messages];
  res.render('cart', { title: 'Your Cart', ...view });
});

// req.body is undefined when a request has no form body, so fall back to {}.
router.post('/cart/add', (req, res) => {
  const body = req.body || {};
  flashIfAny(req, cart.addItem(req, body.productId, body.quantity));
  res.redirect(pageToReturnTo(req));
});

router.post('/cart/update', (req, res) => {
  const body = req.body || {};
  flashIfAny(req, cart.updateItem(req, body.productId, { action: body.action, quantity: body.quantity }));
  res.redirect('/cart');
});

router.post('/cart/remove', (req, res) => {
  const body = req.body || {};
  flashIfAny(req, cart.removeItem(req, body.productId));
  res.redirect('/cart');
});

module.exports = router;
