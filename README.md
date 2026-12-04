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

`npm start` creates the database (`data/store.db`) and adds the sample products and the two test
accounts the first time. To add them without starting the server, run `npm run seed` (safe to run again).
To start over with a fresh database, stop the server and delete `data/store.db`.

## Tests

```bash
npm test
```

Tests use an in-memory database, so they never touch `data/store.db`.

## Test accounts

| Role | Email | Password |
|---|---|---|
| Customer | `customer@group20.store` | `Customer#2026` |
| Manager | `manager@group20.store` | `Manager#2026` |

Both log in on the **Account** page (`/account`). The customer can use the cart, checkout, My Orders,
the wishlist and reviews; you can also create your own customer account on the same page. Managers land
on the **Manager Panel** (`/manager`). For local development only.

## Manager Panel: Sales Reports (REP-2)

`GET /manager/reports` (S10) is the panel's landing page. Pick **Today**, **Last 7 days**, **Last 30 days**
(the default) or type a From / To date (both days included, in the store's local time). It shows
revenue, orders, units sold, average order, the top 5 products (by units), sales by category, and
low-stock alerts. **Revenue is product sales** (item price x quantity), before shipping and tax, so the
total, the top products and the categories always add up to the same number. An empty range says
"No sales between ...". **Export CSV** (`GET /manager/reports.csv`) downloads the same numbers.
Rules: `lib/sales.js`.

## Manager Panel: Inventory (REP-4)

Only managers can open `/manager/...`: a logged-out visitor is sent to log in, a customer gets
"This area is for store managers." (403). A manager also sees a **Manager Panel** link in the store header.

`GET /manager/inventory` (S11) lists every product row with its stock and a status:
**Out of stock** (0), **Low** (5 or fewer) or **OK**, plus tiles counting all, low and out-of-stock
products. Filter with `q` (name), `category` and `status` (`ok`, `low`, `out`).
**Restock** adds the quantity received (1 to 1000) to the stock. Stock lives only in
`products.stock`, so the product page and checkout always show the same number. Rules: `lib/inventory.js`.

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
  schema.sql              the tables (users, products, carts, cart_items)
  seed.js                 sample products (7 categories) + the two test accounts
lib/
  validate-registration.js  Create Account form rules
  auth-token.js           JWT sign/verify and the log-in cookie
  cart.js                 UI-1: the cart rules (add, change, remove, stock checks, guest-cart merge)
  catalog.js              UI-3/UI-4: listing query (search, category, filters, sort, pages), featured products
  flash.js                one-time messages shown at the top of the next page
  money.js                formatPrice(cents) -> "$79.99"
  inventory.js            REP-4: stock status (low = 5 or fewer), inventory filters, restock
  sales.js                REP-2: date ranges, sales metrics, CSV export
middleware/
  auth.js                 every request: who is logged in -> res.locals.user (or null)
  require-manager.js      REP-4: only managers past this point (log in / 403)
routes/
  auth.js                 UI-6: GET /account, POST /register, POST /login, POST /logout
  cart.js                 UI-1: GET /cart, POST /cart/add, POST /cart/update, POST /cart/remove
  products.js             UI-3: GET /products (listing + search), GET /products/:id (product page)
  pages.js                S1 home page, Privacy / Terms / Contact placeholders
  manager.js              REP-4: GET /manager, GET /manager/inventory, POST /manager/inventory/:id/restock
                          order status: GET /manager/orders, POST /manager/orders/:id/status
                          REP-2: GET /manager/reports, GET /manager/reports.csv
views/
  partials/header.ejs     header, search, nav, category bar, flash message
  partials/footer.ejs     footer
  partials/add-to-cart.ejs  the Add to cart button for one product
  partials/product-card.ejs  one product card (home and listing)
  cart.ejs                S4 Shopping Cart
  account.ejs             S7 Log In / Create Account
  home.ejs                S1 Home
  products.ejs            S2 Product Listing / Search Results
  product.ejs             S3 Product Detail
  placeholder.ejs         simple page for placeholders and errors
  manager-inventory.ejs   S11 Inventory (Manager Panel)
  manager-orders.ejs      Orders: move an order's status forward (Manager Panel)
  manager-reports.ejs     S10 Sales Reports (Manager Panel)
  partials/manager-header.ejs, manager-footer.ejs  Manager Panel layout (sidebar)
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
  Show a price with `<%= formatPrice(product.price_cents) %>` in any view.
- One-time messages: `addFlash(req, 'success' | 'warning' | 'danger', 'text')` from `lib/flash.js`,
  then redirect; the next page shows it.

## Shopping cart (UI-1)

| Route | Form fields | What it does |
|---|---|---|
| `GET /cart` | | S4 cart page |
| `POST /cart/add` | `productId`, `quantity` (optional, default 1) | adds to the cart, then goes back to the page it came from |
| `POST /cart/update` | `productId`, `action=minus` / `action=plus` (or `quantity`) | changes the quantity |
| `POST /cart/remove` | `productId` | removes the line |

To put an Add to cart button on a product page or card, include the partial with the product row
(it needs `id`, `name`, `stock`; `colour` and `size` are used in the screen-reader label):

```ejs
<%- include('partials/add-to-cart', { product }) %>
<%- include('partials/add-to-cart', { product, showQuantity: true }) %>   <!-- S3: with a quantity box -->
```

It shows "Out of stock" (disabled) when `stock` is 0. The checks happen on the server either way:

- Out of stock: "Sorry, <name> is out of stock." and nothing is added.
- More than the stock: the quantity is set to the stock with "Only N left of <name> ...".
- If the stock drops later, the cart page lowers the quantity; a line with stock 0 stays, marked
  "Out of stock", and is not counted in the subtotal.
- A guest's cart lives in the session. When they log in or create an account it is added to their
  saved cart (same product: quantities added, capped at the stock), then the guest cart is cleared.
- `Cart (N)` in the header is the number of lines in the cart, not the number of units.

## Checkout (UI-2)

| Route | What it does |
|---|---|
| `GET /checkout` | S5 checkout page: shipping details, shipping method, card, Order Summary |
| `POST /checkout` | checks the form, takes the (mock) payment, places the order, goes to the confirmation |
| `GET /orders/:id` | S6 confirmation: order `G20-<id>`, items, shipping address, card brand + last 4, totals |

- An empty cart, or a cart with an out-of-stock line, is sent back to the cart page with a message.
  If stock dropped since adding, the cart page shows the lowered quantity first.
- Every shipping and card field is checked on the server; each problem shows under its field and
  the typed values stay (never the card number or CVV).
- Shipping: Standard $10, free when the subtotal is $100 or more; Express $12. Tax: 13% HST on the
  subtotal plus shipping, rounded to the cent. All money is whole cents (`lib/checkout.js`).
- **Payment is a mock** - no real money moves. Any card number that passes the Luhn check is approved,
  for example `4242 4242 4242 4242` with any future MM/YY and any 3-digit CVV. The test card
  `4000 0000 0000 0002` is always declined. Only the card brand and last 4 digits are saved.
- Placing an order is one database transaction: stock is lowered, the order and its lines are saved
  (each line keeps the price paid), and the cart is emptied - or, if any product ran short, nothing.
- Only whoever placed an order can open its page: the account it belongs to, or for a guest order the
  same browser session. Anyone else gets "Page not found".

## Order tracking (REP-1)

Logged-in customers see **My Orders** in the header: every order with its date, items, total and
status. Each order page shows a timeline (Placed, Processing, Shipped, Out for Delivery, Delivered)
and an estimated delivery date (5 days for Standard, 2 for Express). Guests keep their confirmation
page for the visit; order tracking needs an account. Nobody can open another customer's order.

Managers move orders on from **Orders** in the Manager Panel (`/manager/orders`): every order, newest
first, filterable by status, with a menu that only offers later statuses (an order never moves back).
Skipping ahead (Placed -> Shipped) records the steps in between, so the customer's timeline has a date
for each. For testing you can also do it from the terminal:

```
npm run order-status -- G20-3 Shipped
npm run order-status -- G20-3 "Out for Delivery"
```

## Browse and search (UI-3)

| Route | What it shows |
|---|---|
| `GET /` | S1 home: hero with Shop Now, Shop by Category tiles, the first 8 products in stock |
| `GET /products` | S2 listing: 12 products per page, with a result count, sort menu and page links |
| `GET /products/:id` | S3 product page: price, stock, description, other colours, quantity, Add to cart |

The listing reads these settings from the URL; every page link and the sort menu keep them:

| Param | Example | Meaning |
|---|---|---|
| `q` | `q=cotton blue` | search: every word must appear in the name, description, category or colour (capitals ignored) |
| `category` | `category=Home%20%26%20Kitchen` | only this category (one of the 7) |
| `sort` | `sort=price_asc` | `featured` (default), `price_asc`, `price_desc`, `name_asc` |
| `page` | `page=2` | page number; a page past the end shows the last page |
| `min`, `max` (UI-4) | `min=10&max=19.99` | price in dollars, both ends included; a bad price shows a message and is ignored |
| `colour` (UI-4) | `colour=Blue&colour=Black` | any of the ticked colours |
| `size` (UI-4) | `size=M&size=L` | any of the ticked sizes |
| `rating` (Sprint 3) | `rating=4` | 4 stars & up: the average of every colour/size of the product; unreviewed products drop out |

Filters: the sidebar on the listing sends `min`, `max`, `colour`, `size` and `rating`. Different filters combine
(Blue AND size M AND under $50); ticked values inside one filter mean "any of these". The colour and
size options are the ones in the current search or category. Each active filter shows as a chip whose
x removes it; Clear all removes every filter but keeps the search, category and sort.

The query is built in `lib/catalog.js` (`buildProductQuery`, `findFilterOptions`).

## Not in this sprint

Email verification, "Remember me", "Forgot password", the show-password button, returning to the previous page after log-in, the My Account page, and real Terms /
Privacy Policy pages. In the cart: promo codes, Move to wishlist, real product images, and keeping the price from when an item was added (the cart always
shows the current price). In browsing: a brand filter, a price slider, review moderation and verified-purchase badges,
image thumbnails and sub-categories.
At checkout: PayPal, a real payment provider, a separate billing address, saved addresses, confirmation
emails, and order tracking (status timeline, carrier, My orders - REP-1).
