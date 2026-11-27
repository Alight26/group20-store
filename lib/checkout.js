// UI-2 Checkout: the rules behind the S5 checkout page, in one place.
//
//   validateCheckout(body)       -> { values, typed, card, errors }  the shipping + card form checks
//   chargeCard(card)             -> the mock payment (no real money moves)
//   computeTotals(subtotal, how) -> shipping, 13% HST and the total, in whole cents
//   placeOrder(req, details)     -> saves the order in ONE transaction, or saves nothing
//
// The card number and CVV are only ever held in memory for the request. They are never saved,
// logged or sent back to the page; an order keeps just the card brand and its last 4 digits.
const db = require('../db');
const { clearCart } = require('./cart');

// ---------- The form ----------

// The 13 provinces and territories, for the Province dropdown. The order saves the code.
const PROVINCES = [
  { code: 'AB', name: 'Alberta' },
  { code: 'BC', name: 'British Columbia' },
  { code: 'MB', name: 'Manitoba' },
  { code: 'NB', name: 'New Brunswick' },
  { code: 'NL', name: 'Newfoundland and Labrador' },
  { code: 'NS', name: 'Nova Scotia' },
  { code: 'NT', name: 'Northwest Territories' },
  { code: 'NU', name: 'Nunavut' },
  { code: 'ON', name: 'Ontario' },
  { code: 'PE', name: 'Prince Edward Island' },
  { code: 'QC', name: 'Quebec' },
  { code: 'SK', name: 'Saskatchewan' },
  { code: 'YT', name: 'Yukon' },
];

const SHIPPING_METHODS = ['standard', 'express'];

// The same email rule as Create Account: one @, a dot after it, no spaces.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Canadian postal code: letter digit letter, an optional space or dash, digit letter digit.
const POSTAL_CODE_PATTERN = /^([A-Za-z]\d[A-Za-z])[ -]?(\d[A-Za-z]\d)$/;
// Phone numbers may be typed with spaces, dashes, dots or brackets: "(519) 884-1970".
const PHONE_PUNCTUATION = /[\s().-]/g;
// Card numbers may be typed in groups: "4242 4242 4242 4242" or "4242-4242-...".
const CARD_PUNCTUATION = /[\s-]/g;
const EXPIRY_PATTERN = /^(\d{1,2})\s*\/\s*(\d{2})$/;

// Form values arrive as strings; anything else (missing, or a repeated field) counts as blank.
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// A required text field: blank or too long gives a message, otherwise null.
function checkRequired(value, label, max) {
  if (value === '') return `Please enter your ${label}.`;
  if (value.length > max) return `Your ${label} must be ${max} characters or fewer.`;
  return null;
}

// The Luhn check digit rule every real card number follows; it catches most typing mistakes.
// From the right, double every second digit (subtract 9 if that is over 9); the sum must end in 0.
function passesLuhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

// MM/YY: a card is good until the end of its expiry month, so this month is still fine.
function checkExpiry(value, now) {
  if (value === '') return 'Please enter the expiry date (MM/YY).';
  const match = value.match(EXPIRY_PATTERN);
  const month = match ? Number(match[1]) : 0;
  if (!match || month < 1 || month > 12) return 'Please enter the expiry date as MM/YY, for example 08/28.';
  const year = 2000 + Number(match[2]);
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth() + 1;
  if (year < thisYear || (year === thisYear && month < thisMonth)) return 'This card has expired.';
  return null;
}

// Checks the whole S5 form. Returns:
//   values - what the order saves (cleaned up once it is valid: postal code as "A1A 1A1",
//            phone as 10 digits). Never holds the card number or CVV.
//   typed  - the same fields exactly as the customer typed them, to show the form again
//            (after an error or a declined card) without changing what they wrote.
//   card   - { number, cvv, expiry, name } for the payment only
//   errors - { fieldName: 'message' }; an empty object means the form is fine
// `now` is only passed by tests, to check expiry dates against a fixed day.
function validateCheckout(body = {}, now = new Date()) {
  const errors = {};
  const values = {
    fullName: text(body.fullName),
    email: text(body.email).toLowerCase(),
    street: text(body.street),
    city: text(body.city),
    province: text(body.province),
    postalCode: text(body.postalCode),
    phone: text(body.phone),
    shippingMethod: text(body.shippingMethod),
    cardExpiry: text(body.cardExpiry),
    cardName: text(body.cardName),
  };
  const typed = { ...values };

  const fullNameError = checkRequired(values.fullName, 'full name', 100);
  if (fullNameError) errors.fullName = fullNameError;

  if (values.email === '') errors.email = 'Please enter your email address.';
  else if (values.email.length > 254 || !EMAIL_PATTERN.test(values.email)) {
    errors.email = 'Please enter a valid email address, like name@example.com.';
  }

  const streetError = checkRequired(values.street, 'street address', 200);
  if (streetError) errors.street = streetError;
  const cityError = checkRequired(values.city, 'city', 100);
  if (cityError) errors.city = cityError;

  if (!PROVINCES.some((province) => province.code === values.province)) {
    errors.province = 'Please choose your province or territory.';
  }

  const postal = values.postalCode.match(POSTAL_CODE_PATTERN);
  if (values.postalCode === '') errors.postalCode = 'Please enter your postal code.';
  else if (!postal) errors.postalCode = 'Please enter a postal code like A1A 1A1.';
  else values.postalCode = `${postal[1]} ${postal[2]}`.toUpperCase();

  const phoneDigits = values.phone.replace(PHONE_PUNCTUATION, '');
  if (values.phone === '') errors.phone = 'Please enter your phone number.';
  else if (!/^\d{10}$/.test(phoneDigits)) errors.phone = 'Please enter a 10-digit phone number.';
  else values.phone = phoneDigits;

  if (!SHIPPING_METHODS.includes(values.shippingMethod)) {
    errors.shippingMethod = 'Please choose a shipping method.';
  }

  // ----- Card -----
  const card = {
    number: text(body.cardNumber).replace(CARD_PUNCTUATION, ''),
    cvv: text(body.cardCvv),
    expiry: values.cardExpiry,
    name: values.cardName,
  };
  if (card.number === '') errors.cardNumber = 'Please enter your card number.';
  else if (!/^\d{13,19}$/.test(card.number) || !passesLuhn(card.number)) {
    errors.cardNumber = 'Please check your card number.';
  }

  const expiryError = checkExpiry(values.cardExpiry, now);
  if (expiryError) errors.cardExpiry = expiryError;

  if (card.cvv === '') errors.cardCvv = 'Please enter the CVV (the 3 or 4 digits on your card).';
  else if (!/^\d{3,4}$/.test(card.cvv)) errors.cardCvv = 'The CVV is 3 or 4 digits.';

  const cardNameError = checkRequired(values.cardName, 'name as it is on the card', 100);
  if (cardNameError) errors.cardName = cardNameError;

  return { values, typed, card, errors };
}

// ---------- Payment (mock) ----------

// The test card that is always declined, so the "declined" path can be shown and tested.
const DECLINED_TEST_CARD = '4000000000000002';

function cardBrand(number) {
  if (number.startsWith('4')) return 'Visa';
  if (number.startsWith('5')) return 'Mastercard';
  if (number.startsWith('34') || number.startsWith('37')) return 'Amex';
  return 'Card';
}

// A stand-in for a real payment provider: no money moves. Every well-formed card is approved
// except the test card above. Returns only what the order may keep: brand + last 4 digits.
function chargeCard(card) {
  if (card.number === DECLINED_TEST_CARD) return { approved: false };
  return { approved: true, brand: cardBrand(card.number), last4: card.number.slice(-4) };
}

// ---------- Totals ----------

const STANDARD_SHIPPING_CENTS = 1000;
const EXPRESS_SHIPPING_CENTS = 1200;
const FREE_SHIPPING_FROM_CENTS = 10000; // Standard is free from a $100 subtotal
const HST_PERCENT = 13; // Ontario HST, charged on the subtotal AND the shipping

function shippingCost(subtotalCents, method) {
  if (method === 'express') return EXPRESS_SHIPPING_CENTS;
  return subtotalCents >= FREE_SHIPPING_FROM_CENTS ? 0 : STANDARD_SHIPPING_CENTS;
}

// Everything is whole cents, so the only rounding is the tax, to the nearest cent.
function computeTotals(subtotalCents, method) {
  const shippingCents = shippingCost(subtotalCents, method);
  const taxCents = Math.round(((subtotalCents + shippingCents) * HST_PERCENT) / 100);
  return { subtotalCents, shippingCents, taxCents, totalCents: subtotalCents + shippingCents + taxCents };
}

// Order 7 is shown to customers as "G20-7".
function formatOrderNumber(orderId) {
  return `G20-${orderId}`;
}

// ---------- Placing the order ----------

function shortStockMessage(line) {
  const product = db.prepare('SELECT stock FROM products WHERE id = ?').get(line.productId);
  const stock = product ? product.stock : 0;
  if (stock === 0) return `Sorry, ${line.label} is out of stock. Please remove it from your cart before checking out.`;
  return `Only ${stock} left of ${line.label}. Please change the quantity in your cart and try again.`;
}

// Saves the order in ONE transaction: lower the stock of every line, save the order and its
// lines, empty the cart. If any line no longer has enough stock, everything is undone, so
// there is never half an order or stock taken for an order that was not placed.
//   details = { values (from validateCheckout), payment { brand, last4 }, lines (from getCartView), totals }
// Returns { orderId } or { error: 'message for the cart page' }.
function placeOrder(req, { values, payment, lines, totals }) {
  const guestCartBefore = req.session.cart;
  db.exec('BEGIN');
  try {
    for (const line of lines) {
      // "AND stock >= ?" makes the check and the change one step, so stock can never go below 0.
      const result = db
        .prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?')
        .run(line.quantity, line.productId, line.quantity);
      if (result.changes === 0) {
        const error = shortStockMessage(line);
        db.exec('ROLLBACK');
        return { error };
      }
    }

    const order = db
      .prepare(
        `INSERT INTO orders (user_id, email, full_name, street, city, province, postal_code, phone,
           shipping_method, subtotal_cents, shipping_cents, tax_cents, total_cents, card_brand, card_last4)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.user ? req.user.id : null,
        values.email, values.fullName, values.street, values.city, values.province, values.postalCode, values.phone,
        values.shippingMethod, totals.subtotalCents, totals.shippingCents, totals.taxCents, totals.totalCents,
        payment.brand, payment.last4,
      );
    const orderId = Number(order.lastInsertRowid);

    const addItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, product_label, price_cents, quantity) VALUES (?, ?, ?, ?, ?)',
    );
    for (const line of lines) {
      addItem.run(orderId, line.productId, line.label, line.priceCents, line.quantity);
    }

    clearCart(req);
    db.exec('COMMIT');
    return { orderId };
  } catch (err) {
    db.exec('ROLLBACK');
    // A guest's cart is in the session, not the database, so put it back by hand.
    if (!req.user) req.session.cart = guestCartBefore;
    throw err;
  }
}

// ---------- Reading an order back (the S6 confirmation page) ----------

// The order with its lines, or undefined. Who may see it is checked by the route.
function findOrder(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return undefined;
  const items = db
    .prepare('SELECT product_label, price_cents, quantity FROM order_items WHERE order_id = ? ORDER BY id')
    .all(orderId);
  return { ...order, items };
}

module.exports = {
  PROVINCES,
  validateCheckout,
  passesLuhn,
  chargeCard,
  computeTotals,
  formatOrderNumber,
  placeOrder,
  findOrder,
};
