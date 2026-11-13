// Unit tests for the UI-2 checkout rules in lib/checkout.js: form checks, the card checks,
// the mock payment, shipping + tax, and placing an order in one transaction.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/server');
const {
  validateCheckout,
  passesLuhn,
  chargeCard,
  computeTotals,
  placeOrder,
  formatOrderNumber,
  PROVINCES,
} = require('../lib/checkout');

// A form that passes every rule; tests change one field at a time.
function checkoutForm(overrides = {}) {
  return {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    street: '75 University Ave W',
    city: 'Waterloo',
    province: 'ON',
    postalCode: 'N2L 3C5',
    phone: '519-884-1970',
    shippingMethod: 'standard',
    cardNumber: '4242 4242 4242 4242',
    cardExpiry: '12/30',
    cardCvv: '123',
    cardName: 'Ada Lovelace',
    ...overrides,
  };
}
// 15 November 2026, so "11/26" is this month and "10/26" is last month.
const NOW = new Date(2026, 10, 15);

test('a complete form has no errors and gives cleaned-up values', () => {
  const { values, card, errors } = validateCheckout(checkoutForm({ postalCode: 'n2l3c5', phone: '(519) 884 1970' }), NOW);
  assert.deepEqual(errors, {});
  assert.equal(values.postalCode, 'N2L 3C5');
  assert.equal(values.phone, '5198841970');
  assert.equal(values.province, 'ON');
  assert.equal(values.shippingMethod, 'standard');
  assert.equal(card.number, '4242424242424242');
  assert.equal(card.cvv, '123');
});

test('there are 13 provinces and territories', () => {
  assert.equal(PROVINCES.length, 13);
  assert.ok(PROVINCES.some((p) => p.code === 'ON' && p.name === 'Ontario'));
  assert.ok(PROVINCES.some((p) => p.code === 'NU' && p.name === 'Nunavut'));
});

test('every missing shipping and card field has its own error (AC3, AC4)', () => {
  const { errors } = validateCheckout({}, NOW);
  for (const field of ['fullName', 'email', 'street', 'city', 'province', 'postalCode', 'phone',
    'cardNumber', 'cardExpiry', 'cardCvv', 'cardName']) {
    assert.ok(errors[field], `${field} has an error`);
  }
});

test('bad email, province, postal code, phone and shipping method are refused (AC3)', () => {
  const cases = {
    email: 'not-an-email',
    province: 'XX',
    postalCode: '12345',
    phone: '555-1234',
    shippingMethod: 'overnight',
  };
  for (const [field, value] of Object.entries(cases)) {
    const { values, errors } = validateCheckout(checkoutForm({ [field]: value }), NOW);
    assert.ok(errors[field], `${field}=${value} is refused`);
    assert.equal(Object.keys(errors).length, 1, `only ${field} has an error`);
    if (field !== 'shippingMethod') assert.equal(values[field], value, 'the typed value is kept');
  }
});

test('the Luhn check accepts real test numbers and refuses a changed digit (AC4)', () => {
  assert.equal(passesLuhn('4242424242424242'), true);
  assert.equal(passesLuhn('5555555555554444'), true);
  assert.equal(passesLuhn('378282246310005'), true);
  assert.equal(passesLuhn('4242424242424241'), false);
});

test('card number must be 13-19 digits and pass Luhn (AC4)', () => {
  for (const number of ['4242 4242 4242 4241', '4242', '42424242424242424242', '4242-abcd-4242-4242']) {
    const { errors } = validateCheckout(checkoutForm({ cardNumber: number }), NOW);
    assert.ok(errors.cardNumber, `${number} is refused`);
  }
  for (const number of ['4242-4242-4242-4242', '378282246310005']) {
    const { errors } = validateCheckout(checkoutForm({ cardNumber: number }), NOW);
    assert.equal(errors.cardNumber, undefined, `${number} is accepted`);
  }
});

test('expiry must be MM/YY and not in the past; this month is still fine (AC4)', () => {
  for (const expiry of ['10/26', '13/30', '00/30', '1230', '12/2030', 'soon']) {
    const { errors } = validateCheckout(checkoutForm({ cardExpiry: expiry }), NOW);
    assert.ok(errors.cardExpiry, `${expiry} is refused`);
  }
  for (const expiry of ['11/26', '01/27', '1 / 27']) {
    const { errors } = validateCheckout(checkoutForm({ cardExpiry: expiry }), NOW);
    assert.equal(errors.cardExpiry, undefined, `${expiry} is accepted`);
  }
});

test('CVV must be 3 or 4 digits (AC4)', () => {
  for (const cvv of ['12', '12345', 'abc']) {
    assert.ok(validateCheckout(checkoutForm({ cardCvv: cvv }), NOW).errors.cardCvv, `${cvv} is refused`);
  }
  for (const cvv of ['123', '1234']) {
    assert.equal(validateCheckout(checkoutForm({ cardCvv: cvv }), NOW).errors.cardCvv, undefined);
  }
});

test('the mock payment declines 4000 0000 0000 0002 and approves others with brand + last 4 (AC6, AC7)', () => {
  assert.deepEqual(chargeCard({ number: '4000000000000002' }), { approved: false });
  assert.deepEqual(chargeCard({ number: '4242424242424242' }), { approved: true, brand: 'Visa', last4: '4242' });
  assert.deepEqual(chargeCard({ number: '5555555555554444' }), { approved: true, brand: 'Mastercard', last4: '4444' });
  assert.deepEqual(chargeCard({ number: '378282246310005' }), { approved: true, brand: 'Amex', last4: '0005' });
  assert.deepEqual(chargeCard({ number: '6011111111111117' }), { approved: true, brand: 'Card', last4: '1117' });
});

test('shipping: Standard $10, free from $100; Express $12 always; 13% HST on subtotal + shipping (AC5)', () => {
  assert.deepEqual(computeTotals(5000, 'standard'),
    { subtotalCents: 5000, shippingCents: 1000, taxCents: 780, totalCents: 6780 });
  assert.deepEqual(computeTotals(9999, 'standard'),
    { subtotalCents: 9999, shippingCents: 1000, taxCents: 1430, totalCents: 12429 });
  assert.deepEqual(computeTotals(10000, 'standard'),
    { subtotalCents: 10000, shippingCents: 0, taxCents: 1300, totalCents: 11300 });
  assert.deepEqual(computeTotals(12997, 'express'),
    { subtotalCents: 12997, shippingCents: 1200, taxCents: 1846, totalCents: 16043 });
  // The S5 wireframe's numbers: $129.97 with free shipping -> tax $16.90, total $146.87.
  assert.deepEqual(computeTotals(12997, 'standard'),
    { subtotalCents: 12997, shippingCents: 0, taxCents: 1690, totalCents: 14687 });
});

test('order numbers show as G20-<id> (AC10)', () => {
  assert.equal(formatOrderNumber(7), 'G20-7');
});

// ---------- placeOrder: one transaction ----------

function makeProduct(name, priceCents, stock) {
  const result = db
    .prepare(`INSERT INTO products (name, category, price_cents, colour, stock) VALUES (?, 'Books', ?, 'Red', ?)`)
    .run(name, priceCents, stock);
  return Number(result.lastInsertRowid);
}
function stockOf(id) {
  return db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;
}
function countOrders() {
  return db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
}
function line(id, name, priceCents, quantity) {
  return { productId: id, label: `${name} (Red)`, priceCents, quantity };
}
function orderDetails(lines) {
  const { values } = validateCheckout(checkoutForm(), NOW);
  const subtotal = lines.reduce((sum, l) => sum + l.priceCents * l.quantity, 0);
  return { values, payment: { brand: 'Visa', last4: '4242' }, lines, totals: computeTotals(subtotal, 'standard') };
}

test('placeOrder saves the order + lines, lowers stock and empties a guest cart (AC7)', () => {
  const a = makeProduct('Rules Book A', 1500, 5);
  const b = makeProduct('Rules Book B', 2500, 3);
  const req = { user: null, session: { cart: [{ productId: a, quantity: 2 }, { productId: b, quantity: 1 }] } };
  const before = countOrders();

  const result = placeOrder(req, orderDetails([line(a, 'Rules Book A', 1500, 2), line(b, 'Rules Book B', 2500, 1)]));

  assert.ok(result.orderId, 'an order id is returned');
  assert.equal(countOrders(), before + 1);
  assert.equal(stockOf(a), 3);
  assert.equal(stockOf(b), 2);
  assert.deepEqual(req.session.cart, []);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(result.orderId);
  assert.deepEqual(items.map((i) => [i.product_id, i.product_label, i.price_cents, i.quantity]),
    [[a, 'Rules Book A (Red)', 1500, 2], [b, 'Rules Book B (Red)', 2500, 1]]);
});

test('placeOrder saves nothing when one line has too little stock: earlier lines are rolled back (AC8)', () => {
  const a = makeProduct('Rules Book C', 1000, 5);
  const b = makeProduct('Rules Book D', 1000, 1);
  const cart = [{ productId: a, quantity: 2 }, { productId: b, quantity: 3 }];
  const req = { user: null, session: { cart: [...cart] } };
  const before = countOrders();

  const result = placeOrder(req, orderDetails([line(a, 'Rules Book C', 1000, 2), line(b, 'Rules Book D', 1000, 3)]));

  assert.equal(result.orderId, undefined);
  assert.match(result.error, /Only 1 left of Rules Book D \(Red\)/);
  assert.equal(countOrders(), before, 'no order saved');
  assert.equal(stockOf(a), 5, 'the first line was rolled back');
  assert.equal(stockOf(b), 1);
  assert.deepEqual(req.session.cart, cart, 'the cart is kept');
});

test('placeOrder says "out of stock" when a line has sold out (AC8)', () => {
  const a = makeProduct('Rules Book E', 1000, 0);
  const req = { user: null, session: { cart: [{ productId: a, quantity: 1 }] } };
  const result = placeOrder(req, orderDetails([line(a, 'Rules Book E', 1000, 1)]));
  assert.match(result.error, /Rules Book E \(Red\) is out of stock/);
});
