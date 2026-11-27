// REP-4: the Manager Panel (wireframes S10/S11). Every route here is for managers only.
// REP-2 (Sales Reports) and manager order status will add their pages to this file.
const express = require('express');
const inventory = require('../lib/inventory');
const { productLabel } = require('../lib/cart');
const { addFlash } = require('../lib/flash');
const { requireManager } = require('../middleware/require-manager');

const router = express.Router();

// The panel's landing page. Inventory for now; REP-2 makes it Sales Reports (S10).
router.get('/manager', requireManager, (req, res) => {
  res.redirect('/manager/inventory');
});

// S11: every product row with its stock, a status badge, the summary tiles and the filters.
router.get('/manager/inventory', requireManager, (req, res) => {
  const filters = inventory.parseInventoryQuery(req.query);
  const products = inventory.findInventory(filters);
  // The current filters as "?q=...&status=...", so a restock comes back to the same view.
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  res.render('manager-inventory', {
    title: 'Inventory',
    filters,
    products,
    summary: inventory.inventorySummary(),
    statuses: inventory.STATUSES,
    lowStockLimit: inventory.LOW_STOCK_LIMIT,
    maxRestock: inventory.MAX_RESTOCK,
    hasFilters: params.size > 0,
    back: params.size > 0 ? `?${params}` : '',
  });
});

// Restock: adds the quantity received to the product's stock.
router.post('/manager/inventory/:id/restock', requireManager, (req, res) => {
  const body = req.body || {};
  // Only a "?..." query string is accepted, so this always stays on the inventory page.
  const back = typeof body.back === 'string' && body.back.startsWith('?') ? body.back : '';
  const quantity = inventory.parseRestockQuantity(body.quantity);
  const productId = /^\d+$/.test(req.params.id) ? Number(req.params.id) : 0;

  if (quantity === null) {
    addFlash(req, 'danger', `Enter a whole number from 1 to ${inventory.MAX_RESTOCK}.`);
  } else {
    const product = productId ? inventory.restockProduct(productId, quantity) : undefined;
    if (product) {
      addFlash(req, 'success', `Restocked ${productLabel(product)}: now ${product.stock} in stock.`);
    } else {
      addFlash(req, 'danger', 'Sorry, we could not find that product.');
    }
  }
  res.redirect(`/manager/inventory${back}`);
});

module.exports = router;
