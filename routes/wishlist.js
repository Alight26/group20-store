// UI-5: the wishlist page (S9) and the forms that save or remove a product.
const express = require('express');
const db = require('../db');
const wishlist = require('../lib/wishlist');
const cart = require('../lib/cart');
const { addFlash } = require('../lib/flash');

const router = express.Router();

const LOG_IN_FIRST = 'Please log in to use your wishlist.';

// The wishlist belongs to an account, so a guest is sent to the log-in page with a message.
function requireLogin(req, res, next) {
  if (req.user) return next();
  addFlash(req, 'warning', LOG_IN_FIRST);
  res.redirect('/account');
}

// The product a form refers to, or undefined if the id is not a real product.
function productFromForm(body) {
  const productId = cart.toPositiveInteger((body || {}).productId);
  if (!productId) return undefined;
  return db.prepare('SELECT id, name, colour, size FROM products WHERE id = ?').get(productId);
}

router.get('/wishlist', requireLogin, (req, res) => {
  res.render('wishlist', { title: 'My Wishlist', items: wishlist.listItems(req.user.id) });
});

// "Add to Wishlist" on the product page (S3): back to that product page.
router.post('/wishlist/add', requireLogin, (req, res) => {
  const product = productFromForm(req.body);
  if (!product) {
    addFlash(req, 'danger', 'Sorry, we could not find that product.');
    return res.redirect('/products');
  }
  wishlist.addItem(req.user.id, product.id);
  addFlash(req, 'success', `Saved ${cart.productLabel(product)} to your wishlist.`);
  res.redirect(`/products/${product.id}`);
});

// Remove works from S3 and S9; "from" says which page to go back to.
router.post('/wishlist/remove', requireLogin, (req, res) => {
  const body = req.body || {};
  const product = productFromForm(body);
  if (product) {
    wishlist.removeItem(req.user.id, product.id);
    addFlash(req, 'success', `Removed ${cart.productLabel(product)} from your wishlist.`);
  }
  res.redirect(product && body.from === 'product' ? `/products/${product.id}` : '/wishlist');
});

// "Add all to cart": every saved product that is in stock goes into the cart, using the cart's
// own rules (quantity 1, capped at stock). Sold-out products stay on the wishlist only.
router.post('/wishlist/add-all', requireLogin, (req, res) => {
  const inStock = wishlist.listItems(req.user.id).filter((item) => item.stock > 0);
  if (inStock.length === 0) {
    addFlash(req, 'warning', 'Nothing on your wishlist is in stock right now.');
    return res.redirect('/wishlist');
  }
  for (const item of inStock) {
    const message = cart.addItem(req, String(item.id), '1');
    // Success messages would repeat once per product, so only show problems (like "Only N left").
    if (message && message.type !== 'success') addFlash(req, message.type, message.text);
  }
  addFlash(req, 'success', `Added ${inStock.length} wishlist ${inStock.length === 1 ? 'item' : 'items'} to your cart.`);
  res.redirect('/cart');
});

module.exports = router;
