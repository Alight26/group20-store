// Integration tests for UI-6: sign up, log in, log out, the JWT cookie and the header.
// They run the real Express app on a free port against an in-memory SQLite database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { format } = require('node:util');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { startServer, createClient, validForm, db } = require('./helpers/server');
const { JWT_SECRET, COOKIE_NAME } = require('../lib/auth-token');

let server;
test.before(async () => { server = await startServer(); });
test.after(async () => { await server.close(); });

function findUser(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
}
function countUsers() {
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
}
// Runs fn while catching everything written to the console, so tests can check the server log
// and so expected errors do not clutter the npm test output.
async function captureLogs(fn) {
  const logged = [];
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const name of Object.keys(original)) {
    // format() turns the arguments into the same text the real console would print.
    console[name] = (...args) => { logged.push(format(...args)); };
  }
  try {
    await fn();
  } finally {
    Object.assign(console, original);
  }
  return logged;
}
function authCookieLine(setCookies) {
  return setCookies.find((line) => line.startsWith(`${COOKIE_NAME}=`));
}

test('GET /account shows both S7 panels with labelled fields (AC15)', async () => {
  const res = await createClient(server.base).request('/account');
  assert.equal(res.status, 200);
  assert.match(res.html, /<h2[^>]*>Log In<\/h2>/);
  assert.match(res.html, /<h2[^>]*>Create Account<\/h2>/);
  assert.match(res.html, /Min\. 8 characters, 1 number, 1 symbol; max\. 72/);
  assert.match(res.html, /Continue as Guest/);
  assert.match(res.html, /Passwords are hashed; sessions use short-lived JWT tokens\./);
  // Every input that is not hidden has a <label for="its id">.
  const ids = [...res.html.matchAll(/<input(?![^>]*type="hidden")[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 9, `expected the S7 inputs, found ${ids.length}`);
  for (const id of ids) {
    assert.match(res.html, new RegExp(`<label[^>]*for="${id}"`), `input #${id} has no label`);
  }
});

test('a complete sign-up creates the account, logs in, redirects to / and shows the welcome (AC1, AC9)', async () => {
  const client = createClient(server.base);
  const res = await client.request('/register', { method: 'POST', form: validForm({ email: 'ac1@example.com' }) });
  assert.equal(res.status, 302);
  assert.equal(res.location, '/');
  assert.ok(authCookieLine(res.setCookies), 'auth cookie is set');

  const user = findUser('ac1@example.com');
  assert.ok(user, 'user row exists');
  assert.equal(user.first_name, 'Ada');
  assert.equal(user.last_name, 'Lovelace');
  assert.equal(user.role, 'customer');

  const home = await client.request('/');
  assert.equal(home.status, 200);
  assert.match(home.html, /Account created - welcome, Ada/);
  assert.match(home.html, /Hi, Ada/);

  // The banner is shown once only.
  const again = await client.request('/');
  assert.doesNotMatch(again.html, /Account created - welcome/);
});

test('blank required fields show an error next to each field and create no account (AC2, AC10)', async () => {
  const before = countUsers();
  const res = await createClient(server.base).request('/register', {
    method: 'POST',
    form: { firstName: '', lastName: '', email: '', password: '', confirmPassword: '' },
  });
  assert.equal(res.status, 400);
  assert.equal(countUsers(), before);
  for (const field of ['firstName', 'lastName', 'email', 'password', 'confirmPassword', 'terms']) {
    assert.match(res.html, new RegExp(`id="reg-${field}-error"`), `error shown for ${field}`);
  }
  assert.match(res.html, /Please enter your first name\./);
});

test('on errors the form keeps names and email but never the passwords (AC10)', async () => {
  const res = await createClient(server.base).request('/register', {
    method: 'POST',
    form: validForm({ firstName: 'Grace', lastName: 'Hopper', email: 'not-an-email', password: 'Keep#me123', confirmPassword: 'Other#999', terms: '' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.html, /value="Grace"/);
  assert.match(res.html, /value="Hopper"/);
  assert.match(res.html, /value="not-an-email"/);
  assert.doesNotMatch(res.html, /Keep#me123/);
  assert.doesNotMatch(res.html, /Other#999/);
  // All three problems at once.
  assert.match(res.html, /Please enter a valid email address/);
  assert.match(res.html, /Passwords do not match\./);
  assert.match(res.html, /You must agree to the Terms and Privacy Policy\./);
  // Still the Account page in the nav.
  assert.match(res.html, /href="\/account" aria-current="page"/);
});

test('kept values are HTML-escaped', async () => {
  const res = await createClient(server.base).request('/register', {
    method: 'POST',
    form: validForm({ firstName: '"><script>alert(1)</script>', terms: '' }),
  });
  assert.equal(res.status, 400);
  assert.doesNotMatch(res.html, /<script>alert\(1\)<\/script>/);
});

test('an invalid email is rejected over HTTP (AC3)', async () => {
  const before = countUsers();
  const res = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'ada@example' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.html, /Please enter a valid email address/);
  assert.equal(countUsers(), before);
});

test('a weak password is rejected and the error states the rule (AC4)', async () => {
  const res = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'weak@example.com', password: 'password1', confirmPassword: 'password1' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.html, /Password must be at least 8 characters and include 1 number and 1 symbol\./);
  assert.equal(findUser('weak@example.com'), undefined);
});

test('mismatched confirm password is rejected (AC5)', async () => {
  const res = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'mismatch@example.com', confirmPassword: 'Secret#999' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.html, /Passwords do not match\./);
  assert.equal(findUser('mismatch@example.com'), undefined);
});

test('not ticking Terms + Privacy is rejected (AC6)', async () => {
  const form = validForm({ email: 'noterms@example.com' });
  delete form.terms;
  const res = await createClient(server.base).request('/register', { method: 'POST', form });
  assert.equal(res.status, 400);
  assert.match(res.html, /You must agree to the Terms and Privacy Policy\./);
  assert.equal(findUser('noterms@example.com'), undefined);
});

test('an existing email is rejected, ignoring case and surrounding spaces (AC7)', async () => {
  const first = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'dupe@example.com' }),
  });
  assert.equal(first.status, 302);

  const res = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: '  DUPE@Example.com  ' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.html, /An account with this email already exists/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'dupe@example.com'").get().n, 1);
});

test('the email is stored trimmed and lowercase (AC7)', async () => {
  await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: '  Mixed.Case@Example.COM ' }),
  });
  assert.ok(findUser('mixed.case@example.com'));
});

test('the password is stored only as a bcrypt hash, never in the database or logs (AC8)', async () => {
  const plain = 'Plain#Text987';
  const logged = await captureLogs(async () => {
    const res = await createClient(server.base).request('/register', {
      method: 'POST', form: validForm({ email: 'hash@example.com', password: plain, confirmPassword: plain }),
    });
    assert.equal(res.status, 302);
  });

  const user = findUser('hash@example.com');
  assert.match(user.password_hash, /^\$2[aby]\$10\$/);
  assert.equal(await bcrypt.compare(plain, user.password_hash), true);
  for (const value of Object.values(user)) {
    assert.ok(!String(value).includes(plain), 'plain password found in a users column');
  }
  assert.ok(!logged.some((line) => line.includes(plain)), 'plain password found in the logs');
});

test('"Email me about deals" is optional and saved with the account (AC11)', async () => {
  await createClient(server.base).request('/register', { method: 'POST', form: validForm({ email: 'deals@example.com', deals: 'on' }) });
  await createClient(server.base).request('/register', { method: 'POST', form: validForm({ email: 'nodeals@example.com' }) });
  assert.equal(findUser('deals@example.com').wants_deals, 1);
  assert.equal(findUser('nodeals@example.com').wants_deals, 0);
});

test('log in with the right email + password redirects to / and logs in (AC12)', async () => {
  await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ firstName: 'Linus', email: 'login@example.com' }),
  });
  const client = createClient(server.base);
  const res = await client.request('/login', {
    method: 'POST', form: { email: '  LOGIN@example.com ', password: 'Secret#123' },
  });
  assert.equal(res.status, 302);
  assert.equal(res.location, '/');
  assert.ok(authCookieLine(res.setCookies));
  const home = await client.request('/');
  assert.match(home.html, /Hi, Linus/);
});

test('a wrong password or unknown email gives the same generic error (AC12)', async () => {
  await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'generic@example.com' }),
  });
  const wrongPassword = await createClient(server.base).request('/login', {
    method: 'POST', form: { email: 'generic@example.com', password: 'Wrong#123' },
  });
  const unknownEmail = await createClient(server.base).request('/login', {
    method: 'POST', form: { email: 'nobody@example.com', password: 'Secret#123' },
  });
  for (const res of [wrongPassword, unknownEmail]) {
    assert.equal(res.status, 401);
    assert.match(res.html, /Email or password is incorrect/);
    assert.equal(authCookieLine(res.setCookies), undefined);
    assert.doesNotMatch(res.html, /no account|not found|wrong password/i);
  }
  // The typed email is kept so the customer can fix the password.
  assert.match(wrongPassword.html, /value="generic@example.com"/);
});

test('the session is a JWT in an httpOnly, sameSite lax cookie lasting 2h (AC13)', async () => {
  const res = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'cookie@example.com' }),
  });
  const line = authCookieLine(res.setCookies);
  assert.match(line, /HttpOnly/i);
  assert.match(line, /SameSite=Lax/i);
  assert.match(line, /Max-Age=7200/i);
  assert.match(line, /Path=\//i);
  assert.doesNotMatch(line, /Secure/i, 'not secure outside production, so it works on http://localhost');

  const token = line.split(';')[0].slice(COOKIE_NAME.length + 1);
  const payload = jwt.verify(token, JWT_SECRET);
  assert.equal(payload.id, findUser('cookie@example.com').id);
  assert.equal(payload.role, 'customer');
  assert.equal(payload.exp - payload.iat, 2 * 60 * 60);
  assert.equal(payload.password_hash, undefined);
});

test('log out clears the cookie and the header goes back to Account (AC13, AC14)', async () => {
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ firstName: 'Out', email: 'logout@example.com' }) });
  const loggedIn = await client.request('/');
  assert.match(loggedIn.html, /Hi, Out/);
  assert.match(loggedIn.html, /action="\/logout"/);

  const res = await client.request('/logout', { method: 'POST' });
  assert.equal(res.status, 302);
  assert.equal(res.location, '/');
  assert.match(authCookieLine(res.setCookies), /Expires=Thu, 01 Jan 1970/i);
  assert.equal(client.cookies[COOKIE_NAME], undefined);

  const after = await client.request('/');
  assert.doesNotMatch(after.html, /Hi, Out/);
  assert.match(after.html, /href="\/account"[^>]*>\s*Account\s*</);
});

test('a tampered or expired token is treated as logged out, not an error (AC13)', async () => {
  await createClient(server.base).request('/register', { method: 'POST', form: validForm({ firstName: 'Eve', email: 'tamper@example.com' }) });
  const id = findUser('tamper@example.com').id;

  const forged = jwt.sign({ id, role: 'manager' }, 'not-the-secret', { expiresIn: '2h' });
  const expired = jwt.sign({ id, role: 'customer' }, JWT_SECRET, { expiresIn: -10 });
  for (const token of [forged, expired, 'garbage']) {
    const client = createClient(server.base);
    client.cookies[COOKIE_NAME] = token;
    const res = await client.request('/');
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.html, /Hi, Eve/);
    assert.match(res.html, />\s*Account\s*</);
  }
});

test('a token for a deleted user is treated as logged out', async () => {
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ firstName: 'Gone', email: 'gone@example.com' }) });
  db.prepare("DELETE FROM users WHERE email = 'gone@example.com'").run();
  const res = await client.request('/');
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.html, /Hi, Gone/);
});

test('the header escapes the first name', async () => {
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ firstName: '<b>Bold</b>', email: 'escape@example.com' }) });
  const res = await client.request('/');
  assert.doesNotMatch(res.html, /<b>Bold<\/b>/);
  assert.match(res.html, /&lt;b&gt;Bold&lt;\/b&gt;/);
});

test('every page has the global layout: logo, search, nav, 7 categories, footer links', async () => {
  const res = await createClient(server.base).request('/');
  assert.equal(res.status, 200);
  assert.match(res.html, /G20/);
  assert.match(res.html, /Group 20 Store/);
  assert.match(res.html, /name="q"/);
  for (const link of ['Home', 'Categories', 'Wishlist', 'Cart', 'Account']) {
    assert.match(res.html, new RegExp(`>\\s*${link}\\b`), `nav has ${link}`);
  }
  for (const category of ['All', 'Electronics', 'Clothing', 'Home &amp; Kitchen', 'Sports', 'Books', 'Toys', 'Beauty']) {
    assert.ok(res.html.includes(`>${category}<`), `category bar has ${category}`);
  }
  for (const path of ['/privacy', '/terms', '/contact']) {
    assert.ok(res.html.includes(`href="${path}"`), `footer links ${path}`);
    const page = await createClient(server.base).request(path);
    assert.equal(page.status, 200, `${path} loads`);
  }
});

test('an unknown page returns a 404 inside the layout', async () => {
  const res = await createClient(server.base).request('/no-such-page');
  assert.equal(res.status, 404);
  assert.match(res.html, /Group 20 Store/);
  assert.match(res.html, /Page not found/);
});

test('an oversized form gets the "Something went wrong" page with its real status, not a crash', async () => {
  let res;
  const logged = await captureLogs(async () => {
    res = await createClient(server.base).request('/register', {
      method: 'POST', form: validForm({ email: 'big@example.com', password: 'A'.repeat(200 * 1024) }),
    });
  });
  assert.equal(res.status, 413);
  assert.match(res.html, /Something went wrong/);
  assert.match(res.html, /Group 20 Store/);
  assert.doesNotMatch(res.html, /ReferenceError|node_modules|\n\s+at /);
  // Retrying will not help with a 4xx, so the page asks the customer to check the form instead.
  assert.match(res.html, /That form could not be sent\. Please check what you entered and try again\./);
  assert.doesNotMatch(res.html, /Please try again in a moment/);
  // A 4xx is logged as one short line, without a stack trace.
  assert.equal(logged.length, 1);
  assert.match(logged[0], /413/);
  assert.doesNotMatch(logged.join('\n'), /\n\s+at /);
});

test('a rejected form never puts the plain password in the server log (AC8)', async () => {
  const plain = 'Leak#Check4321';
  const form = validForm({ email: 'fields@example.com', password: plain, confirmPassword: plain });
  // More than 1000 fields makes the body parser reject the form and attach the raw body to its error.
  for (let i = 0; i < 1001; i += 1) form[`extra${i}`] = 'x';
  let res;
  const logged = await captureLogs(async () => {
    res = await createClient(server.base).request('/register', { method: 'POST', form });
  });
  assert.equal(res.status, 413);
  assert.ok(logged.length > 0, 'the error should still be logged');
  // The raw body is URL-encoded, so look for the password in both forms.
  const encoded = new URLSearchParams({ p: plain }).toString().slice(2);
  assert.ok(!logged.some((line) => line.includes(plain) || line.includes(encoded)), 'plain password found in the logs');
});

test('POST /login with no form body gives the generic error, not a 500 (AC12)', async () => {
  const res = await createClient(server.base).request('/login', { method: 'POST' });
  assert.equal(res.status, 401);
  assert.match(res.html, /Email or password is incorrect/);
});

test('a password longer than 72 bytes is rejected over HTTP, since bcrypt ignores the rest (AC4)', async () => {
  const long = 'A'.repeat(72) + '1!';
  const res = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'long@example.com', password: long, confirmPassword: long }),
  });
  assert.equal(res.status, 400);
  assert.match(res.html, /Password is too long \(72 characters max; some accented letters and emoji count as more than one\)\./);
  assert.equal(findUser('long@example.com'), undefined);
});

test('GET /account sends a logged-in user to the home page', async () => {
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ email: 'already@example.com' }) });
  const res = await client.request('/account');
  assert.equal(res.status, 302);
  assert.equal(res.location, '/');
});

// ---------- UI-2 Sprint 1 fixes ----------

// A product for the session tests below (auth tests otherwise need none).
function makeAuthTestProduct() {
  const result = db
    .prepare(`INSERT INTO products (name, category, price_cents, colour, stock) VALUES ('Session Lamp', 'Home & Kitchen', 1000, 'White', 5)`)
    .run();
  return Number(result.lastInsertRowid);
}

test('log in and sign-up give a new session id; the guest cart merge and messages still work (UI-2 AC13)', async () => {
  for (const how of ['sign-up', 'log in']) {
    const email = `fixation-${how === 'sign-up' ? 'a' : 'b'}@example.com`;
    if (how === 'log in') {
      await createClient(server.base).request('/register', { method: 'POST', form: validForm({ email }) });
    }
    const client = createClient(server.base);
    const productId = makeAuthTestProduct();
    await client.request('/cart/add', { method: 'POST', form: { productId: String(productId), quantity: '2' } });
    const guestSessionId = client.cookies['connect.sid'];
    assert.ok(guestSessionId, `${how}: the guest has a session`);

    const res = how === 'sign-up'
      ? await client.request('/register', { method: 'POST', form: validForm({ email }) })
      : await client.request('/login', { method: 'POST', form: { email, password: 'Secret#123' } });
    assert.equal(res.status, 302, how);
    assert.ok(client.cookies['connect.sid'], `${how}: there is a session afterwards`);
    assert.notEqual(client.cookies['connect.sid'], guestSessionId, `${how}: the session id changed`);

    // The merged cart is in the account, and the old session id no longer holds anything.
    const userId = findUser(email).id;
    const saved = db
      .prepare('SELECT ci.quantity FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ? AND ci.product_id = ?')
      .get(userId, productId);
    assert.equal(saved.quantity, 2, `${how}: the guest cart was merged`);
    const oldSession = createClient(server.base);
    oldSession.cookies['connect.sid'] = guestSessionId;
    assert.match((await oldSession.request('/cart')).html, /Your cart is empty/, `${how}: the old session is gone`);

    if (how === 'sign-up') {
      // The flash message added before the new session was made still shows on the next page.
      assert.match((await client.request('/')).html, /Account created - welcome, Ada/);
    }
  }
});

test('a stock message from the cart merge still shows after log in (UI-2 AC13)', async () => {
  const email = 'fixation-c@example.com';
  await createClient(server.base).request('/register', { method: 'POST', form: validForm({ email }) });
  const client = createClient(server.base);
  const productId = makeAuthTestProduct();
  await client.request('/cart/add', { method: 'POST', form: { productId: String(productId), quantity: '3' } });
  db.prepare('UPDATE products SET stock = 1 WHERE id = ?').run(productId);
  await client.request('/login', { method: 'POST', form: { email, password: 'Secret#123' } });
  assert.match((await client.request('/')).html, /Only 1 left of Session Lamp \(White\)/);
});

test('GET /login goes to the Account page (UI-2 AC14)', async () => {
  const res = await createClient(server.base).request('/login');
  assert.equal(res.status, 302);
  assert.equal(res.location, '/account');
});

test('log-in and sign-up go back to a page on this site given as next, and ignore anything else', async () => {
  await createClient(server.base).request('/register', { method: 'POST', form: validForm({ email: 'next@example.com' }) });
  const cases = [
    ['/checkout', '/checkout'],
    ['https://evil.example/', '/'],
    ['//evil.example/', '/'],
    ['/\\evil.example/', '/'],
    ['', '/'],
  ];
  for (const [next, expected] of cases) {
    const res = await createClient(server.base).request('/login', {
      method: 'POST', form: { email: 'next@example.com', password: 'Secret#123', next },
    });
    assert.equal(res.location, expected, `log-in next=${next}`);
  }
  const signUp = await createClient(server.base).request('/register', {
    method: 'POST', form: validForm({ email: 'next2@example.com', next: '/checkout' }),
  });
  assert.equal(signUp.location, '/checkout');
});

test('a logged-in user who opens /account?next=/checkout goes straight there', async () => {
  const client = createClient(server.base);
  await client.request('/register', { method: 'POST', form: validForm({ email: 'next3@example.com' }) });
  const res = await client.request('/account?next=/checkout');
  assert.equal(res.location, '/checkout');
});
