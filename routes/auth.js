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

// Renders S7. Passwords are never passed back to the page.
function renderAccountPage(res, status, data = {}) {
  res.status(status).render('account', {
    title: 'Log In / Create Account',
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
  // Already logged in: there is nothing to do here yet (My Account, S8, comes later).
  if (req.user) return res.redirect('/');
  renderAccountPage(res, 200);
});

// The S7 forms post to /login; someone who opens or bookmarks that address gets the page itself.
router.get('/login', (req, res) => {
  res.redirect('/account');
});

router.post('/register', async (req, res, next) => {
  try {
    const { values, password, errors } = validateRegistration(req.body);

    // Only ask the database about the email once the rest of the form is clean.
    if (Object.keys(errors).length === 0 && findUserByEmail(values.email)) {
      errors.email = DUPLICATE_EMAIL;
    }
    if (Object.keys(errors).length > 0) {
      return renderAccountPage(res, 400, { register: { values, errors } });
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
        return renderAccountPage(res, 400, { register: { values, errors: { email: DUPLICATE_EMAIL } } });
      }
      throw err;
    }

    const userId = Number(result.lastInsertRowid);
    addFlash(req, 'success', `Account created - welcome, ${values.firstName}`);
    // UI-1: what they put in the cart as a guest becomes their account cart.
    addCartMergeMessages(req, mergeGuestCart(req, userId));
    await startNewSession(req);

    setAuthCookie(res, { id: userId, role: 'customer' });
    res.redirect('/');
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
      return renderAccountPage(res, 401, { login: { email, error: LOGIN_FAILED } });
    }

    // UI-1: add the guest cart to this user's saved cart before the cookie is set,
    // so the first page after log-in already shows the merged cart.
    addCartMergeMessages(req, mergeGuestCart(req, user.id));
    await startNewSession(req);

    setAuthCookie(res, user);
    res.redirect('/');
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.redirect('/');
});

module.exports = router;
