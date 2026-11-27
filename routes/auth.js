// UI-6: the S7 page (Log In + Create Account), sign-up, log-in and log-out.
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { validateRegistration } = require('../lib/validate-registration');
const { setAuthCookie, clearAuthCookie } = require('../lib/auth-token');
const { mergeGuestCart } = require('../lib/cart');
const { addFlash } = require('../lib/flash');

const router = express.Router();

const DUPLICATE_EMAIL = 'An account with this email already exists.';
const LOGIN_FAILED = 'Email or password is incorrect.';

// Compared against when the email is unknown, so a wrong email takes as long as a wrong
// password and the form does not reveal which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

// Where to go after log-in or sign-up. A page can send the customer here with ?next=/checkout
// so they come back to it (UI-2: the checkout guest banner). Only a path on this site is
// accepted: "https://..." or "//other-site" would let a link send someone to another website
// right after logging in ("open redirect"), so anything else goes to the home page.
function safeNextPath(next) {
  if (typeof next !== 'string') return '/';
  const isLocalPath = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\');
  return isLocalPath ? next : '/';
}

// Renders S7. Passwords are never passed back to the page.
// `next` is kept in a hidden field so a failed attempt still returns to the right page.
function renderAccountPage(res, status, data = {}) {
  const next = safeNextPath(data.next);
  res.status(status).render('account', {
    title: 'Log In / Create Account',
    next: next === '/' ? '' : next,
    register: { values: {}, errors: {}, ...data.register },
    login: { email: '', error: null, ...data.login },
  });
}

// Tells the customer when the guest-cart merge had to change something (stock limits).
function addCartMergeMessages(req, messages) {
  for (const message of messages) addFlash(req, message.type, message.text);
}

// UI-2: log-in and sign-up give the browser a new session id. Without this, someone who got a
// browser to use a session id they know (before log-in) would share that session afterwards
// ("session fixation"). The old session is deleted; what the next pages still need is carried over:
// the flash messages, and the guest orders this browser may still look at (UI-2).
// The guest cart is not carried over: mergeGuestCart has already moved it into the account.
function startNewSession(req) {
  const keep = { flash: req.session.flash, orderIds: req.session.orderIds };
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      for (const [key, value] of Object.entries(keep)) {
        if (value !== undefined) req.session[key] = value;
      }
      resolve();
    });
  });
}

function findUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
}

router.get('/account', (req, res) => {
  // Already logged in: there is nothing to do here yet (My Account, S8, comes later),
  // so go on to where they were heading.
  if (req.user) return res.redirect(safeNextPath(req.query.next));
  renderAccountPage(res, 200, { next: req.query.next });
});

// The S7 forms post to /login; someone who opens or bookmarks that address gets the page itself.
router.get('/login', (req, res) => {
  res.redirect('/account');
});

router.post('/register', async (req, res, next) => {
  try {
    const { values, password, errors } = validateRegistration(req.body);
    const next = (req.body || {}).next;

    // Only ask the database about the email once the rest of the form is clean.
    if (Object.keys(errors).length === 0 && findUserByEmail(values.email)) {
      errors.email = DUPLICATE_EMAIL;
    }
    if (Object.keys(errors).length > 0) {
      return renderAccountPage(res, 400, { register: { values, errors }, next });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let result;
    try {
      result = db
        .prepare(
          `INSERT INTO users (first_name, last_name, email, password_hash, wants_deals)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(values.firstName, values.lastName, values.email, passwordHash, values.wantsDeals ? 1 : 0);
    } catch (err) {
      // Two sign-ups with the same email at the same moment: the UNIQUE rule catches the second.
      if (/UNIQUE/.test(err.message)) {
        return renderAccountPage(res, 400, { register: { values, errors: { email: DUPLICATE_EMAIL } }, next });
      }
      throw err;
    }

    const userId = Number(result.lastInsertRowid);
    addFlash(req, 'success', `Account created - welcome, ${values.firstName}`);
    // UI-1: what they put in the cart as a guest becomes their account cart.
    addCartMergeMessages(req, mergeGuestCart(req, userId));
    await startNewSession(req);

    setAuthCookie(res, { id: userId, role: 'customer' });
    res.redirect(safeNextPath(next));
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    // req.body is undefined when the request had no form body.
    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const user = email ? findUserByEmail(email) : undefined;
    const passwordMatches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

    if (!user || !passwordMatches) {
      return renderAccountPage(res, 401, { login: { email, error: LOGIN_FAILED }, next: body.next });
    }

    // UI-1: add the guest cart to this user's saved cart before the cookie is set,
    // so the first page after log-in already shows the merged cart.
    addCartMergeMessages(req, mergeGuestCart(req, user.id));
    await startNewSession(req);

    setAuthCookie(res, user);
    // REP-4: managers use the same log-in and land on the Manager Panel, unless a link sent them
    // somewhere else on purpose (?next=). Customers go back to where they were heading.
    const defaultPage = user.role === 'manager' ? '/manager' : '/';
    const nextPath = safeNextPath(body.next);
    res.redirect(nextPath === '/' ? defaultPage : nextPath);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.redirect('/');
});

module.exports = router;
