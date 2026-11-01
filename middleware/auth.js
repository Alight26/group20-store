// Runs on every request. Works out who is logged in from the JWT cookie and puts them on
// res.locals.user (so every EJS view can use `user`) and req.user. Never blocks a page:
// no cookie, a forged or expired token, or a deleted user all simply mean "logged out" (null).
const db = require('../db');
const { COOKIE_NAME, verifyToken } = require('../lib/auth-token');

// Reads one cookie from the raw "Cookie: a=1; b=2" header (so we do not need cookie-parser).
function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function loadCurrentUser(req, res, next) {
  let user = null;
  const payload = verifyToken(readCookie(req, COOKIE_NAME));
  if (payload) {
    // Reload from the database so the header shows the current name and deleted users are logged out.
    const row = db
      .prepare('SELECT id, first_name, last_name, email, role FROM users WHERE id = ?')
      .get(payload.id);
    if (row) {
      user = { id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email, role: row.role };
    }
  }
  req.user = user;
  res.locals.user = user;
  next();
}

module.exports = { loadCurrentUser };
