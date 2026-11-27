// UI-2: the S5 checkout page, placing an order, and the S6 confirmation page.
// The rules live in lib/checkout.js; these routes check the cart, read the form and redirect.
const express = require('express');
const { getCartView, countLines, toPositiveInteger } = require('../lib/cart');
const checkout = require('../lib/checkout');
const orders = require('../lib/orders');
const { addFlash } = require('../lib/flash');

const router = express.Router();

const EMPTY_CART = 'Your cart is empty. Add something before checking out.';
const DECLINED = 'Your card was declined. No order was placed.';

// The cart as checkout sees it, or a reason to send the customer back to the cart page:
//   - an empty cart has nothing to buy
//   - a sold-out line must be removed first (it would not be in the total)
//   - if stock dropped since adding, getCartView lowers the quantity; the customer should see
//     that on the cart page before paying for a different amount
function cartForCheckout(req) {
  const view = getCartView(req);
  if (view.lines.length === 0) return { problems: [{ type: 'warning', text: EMPTY_CART }] };
  const soldOut = view.lines.filter((line) => line.outOfStock);
  if (soldOut.length > 0) {
    return {
      problems: soldOut.map((line) => ({
        type: 'danger',
        text: `Sorry, ${line.label} is out of stock. Please remove it from your cart before checking out.`,
      })),
    };
  }
  if (view.messages.length > 0) return { problems: view.messages };
  return { view };
}

function backToCart(req, res, problems) {
  for (const problem of problems) addFlash(req, problem.type, problem.text);
  res.redirect('/cart');
}

// What the form starts with: empty for a guest, name + email filled in for a logged-in customer.
function startingValues(user) {
  if (!user) return { shippingMethod: 'standard' };
  return { fullName: `${user.firstName} ${user.lastName}`, email: user.email, shippingMethod: 'standard' };
}

// Renders S5. `values` never holds the card number or CVV, so they are never sent back.
function renderCheckout(res, status, { view, values, errors = {}, declined = false }) {
  // Totals for both methods: the page shows the chosen one and its script swaps them on change.
  const totalsByMethod = {
    standard: checkout.computeTotals(view.subtotalCents, 'standard'),
    express: checkout.computeTotals(view.subtotalCents, 'express'),
  };
  res.status(status).render('checkout', {
    title: 'Checkout',
    lines: view.lines,
    values,
    errors,
    declined,
    totalsByMethod,
    provinces: checkout.PROVINCES,
  });
}

router.get('/checkout', (req, res) => {
  const { view, problems } = cartForCheckout(req);
  if (problems) return backToCart(req, res, problems);
  renderCheckout(res, 200, { view, values: startingValues(req.user) });
});

router.post('/checkout', (req, res) => {
  // A double-click on Place Order sends the form twice. The first one places the order and
  // empties the cart, but the browser shows the answer to the second one. So while the
  // confirmation has not been seen yet, an empty cart here means "already placed": send the
  // customer to that order instead of to the empty cart (a guest has no order list to find it in).
  const justPlacedOrderId = req.session.justPlacedOrderId;
  if (justPlacedOrderId && countLines(req) === 0) return res.redirect(`/orders/${justPlacedOrderId}`);

  const { view, problems } = cartForCheckout(req);
  if (problems) return backToCart(req, res, problems);

  // The form is shown again with what was typed (typed), the order saves the cleaned values.
  const { values, typed, card, errors } = checkout.validateCheckout(req.body || {});
  if (Object.keys(errors).length > 0) return renderCheckout(res, 400, { view, values: typed, errors });

  const payment = checkout.chargeCard(card);
  // 402 Payment Required: the form was fine, the payment was not. Nothing has been saved.
  if (!payment.approved) return renderCheckout(res, 402, { view, values: typed, declined: true });

  const totals = checkout.computeTotals(view.subtotalCents, values.shippingMethod);
  const result = checkout.placeOrder(req, { values, payment, lines: view.lines, totals });
  if (result.error) return backToCart(req, res, [{ type: 'danger', text: result.error }]);

  // A guest has no account, so the session remembers which orders they may look at.
  if (!req.user) req.session.orderIds = [...(req.session.orderIds || []), result.orderId];
  // The thank-you banner shows on the next view of this order only.
  req.session.justPlacedOrderId = result.orderId;
  res.redirect(`/orders/${result.orderId}`);
});

// Only whoever placed an order may see it: the account it belongs to, or for a guest order the
// same browser session. Anyone else gets the same 404 as for an order that does not exist,
// so order numbers cannot be guessed.
function canView(req, order) {
  if (order.user_id !== null) return Boolean(req.user) && req.user.id === order.user_id;
  return (req.session.orderIds || []).includes(order.id);
}

// REP-1: "My Orders" - every order of the logged-in customer. Guests have no order list
// (tracking is for accounts); they keep their confirmation page for this visit.
router.get('/orders', (req, res) => {
  if (!req.user) {
    addFlash(req, 'warning', 'Please log in to see your orders.');
    return res.redirect('/account?next=/orders');
  }
  res.render('orders', {
    title: 'My Orders',
    orders: orders.listOrdersForUser(req.user.id),
    formatOrderNumber: checkout.formatOrderNumber,
    toDate: orders.toDate,
  });
});

router.get('/orders/:id', (req, res, next) => {
  const orderId = toPositiveInteger(req.params.id);
  const order = orderId ? checkout.findOrder(orderId) : undefined;
  if (!order || !canView(req, order)) return next(); // falls through to the 404 page

  const justPlaced = req.session.justPlacedOrderId === order.id;
  if (justPlaced) delete req.session.justPlacedOrderId;
  res.render('order', {
    title: `Order ${checkout.formatOrderNumber(order.id)}`,
    order,
    orderNumber: checkout.formatOrderNumber(order.id),
    justPlaced,
    // REP-1: the status timeline and the (estimated) delivery date.
    steps: orders.timeline(order),
    delivery: orders.deliveryDate(order),
  });
});

module.exports = router;
