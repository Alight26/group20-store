// The login "session" is a signed JWT kept in an httpOnly cookie (the page's JavaScript cannot read it).
const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'token';
const TWO_HOURS_IN_SECONDS = 2 * 60 * 60;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

if (IS_PRODUCTION && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set when NODE_ENV=production');
}
// The default is only for running the project on your own computer.
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-jwt-secret-change-me';

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: IS_PRODUCTION, // https only in production, so it still works on http://localhost
  path: '/',
};

// Signs a token holding only the user's id and role - never names, emails or passwords.
function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: TWO_HOURS_IN_SECONDS });
}

// Returns the token's payload, or null if it is missing, forged or expired.
function verifyToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

function setAuthCookie(res, user) {
  res.cookie(COOKIE_NAME, signToken(user), { ...cookieOptions, maxAge: TWO_HOURS_IN_SECONDS * 1000 });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions);
}

module.exports = { COOKIE_NAME, JWT_SECRET, signToken, verifyToken, setAuthCookie, clearAuthCookie };
