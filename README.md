# Group 20 Store

CP317A (Software Engineering, Wilfrid Laurier) group project. A simple online store: customers browse,
filter and buy products; managers monitor sales and inventory.

Stack: Node.js + Express, EJS templates, Bootstrap 5 (CDN), SQLite (Node's built-in `node:sqlite`),
bcryptjs for passwords, a JWT in an httpOnly cookie for log-in, `node:test` for tests. No build step.

## Setup

You need **Node.js 22.13 or newer** (`node -v`). `node:sqlite` does not exist in older versions.

```bash
npm install
npm start
```

Open http://localhost:3000.

`npm start` creates the database (`data/store.db`) and adds the sample products and the manager account
the first time. To add them without starting the server, run `npm run seed` (safe to run again).
To start over with a fresh database, stop the server and delete `data/store.db`.

## Tests

```bash
npm test
```

Tests use an in-memory database, so they never touch `data/store.db`.

## Seeded manager account

| Email | Password |
|---|---|
| `manager@group20.store` | `Manager#2026` |

Managers use the same log-in page as customers. In Sprint 1 they land on the home page like everyone
else; the manager dashboard comes in Sprint 3. For local development only.

## Environment variables (all optional)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `DB_PATH` | `data/store.db` | SQLite database file (`:memory:` for a throwaway database) |
| `JWT_SECRET` | a dev-only value | Signs the log-in token. **Required** when `NODE_ENV=production` |
| `SESSION_SECRET` | a dev-only value | Signs the session cookie (flash messages, guest cart). **Required** when `NODE_ENV=production` |
| `NODE_ENV` | (unset) | `production` makes cookies https-only and requires the two secrets |

## Project structure

Organised by feature, so each teammate can work in their own files.

```
server.js                 starts the app (npm start)
app.js                    builds the Express app: middleware, routes, 404 and error pages
db/
  index.js                opens SQLite and creates the tables
  schema.sql              the tables (users, products)
  seed.js                 sample products (7 categories) + the manager account
lib/
  validate-registration.js  Create Account form rules
  auth-token.js           JWT sign/verify and the log-in cookie
middleware/
  auth.js                 every request: who is logged in -> res.locals.user (or null)
routes/
  auth.js                 UI-6: GET /account, POST /register, POST /login, POST /logout
  pages.js                home page placeholder, Privacy / Terms / Contact placeholders
views/
  partials/header.ejs     header, search, nav, category bar, flash message
  partials/footer.ejs     footer
  account.ejs             S7 Log In / Create Account
  home.ejs                placeholder home (replaced by S1)
  placeholder.ejs         simple page for placeholders and errors
public/css/style.css      small additions to Bootstrap
test/                     node:test tests (*.test.js) and helpers
```

### Adding a feature

- Put routes in a new file in `routes/` and mount it in `app.js` (see the comment there).
- Start each view with `<%- include('partials/header') %>` and end with `<%- include('partials/footer') %>`,
  and pass a `title` when rendering.
- `user` is available in every view and as `req.user` in routes: `{ id, firstName, lastName, email, role }`,
  or `null` when nobody is logged in.
- Prices are stored in whole cents (`price_cents`, `7999` = $79.99). Each product row has one colour and one size.

## Not in this sprint

Email verification, "Remember me", "Forgot password", the show-password button, redirecting managers
to the dashboard, returning to the previous page after log-in, the My Account page, and real Terms /
Privacy Policy pages.
