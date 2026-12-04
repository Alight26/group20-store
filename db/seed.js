// Fills the database with sample products, one manager account and one test customer.
// Safe to run many times: it only adds what is missing.
//   npm run seed          (npm start also runs it, so a fresh clone just works)
const bcrypt = require('bcryptjs');

const CATEGORIES = ['Electronics', 'Clothing', 'Home & Kitchen', 'Sports', 'Books', 'Toys', 'Beauty'];

// The manager logs in on the same S7 page as customers. Documented in the README.
const MANAGER_EMAIL = 'manager@group20.store';
const MANAGER_PASSWORD = 'Manager#2026';

// A ready-made customer so a grader can try the logged-in features without signing up.
// The password follows the sign-up rules (8+ characters, a number, a symbol). Documented in the README.
const CUSTOMER_EMAIL = 'customer@group20.store';
const CUSTOMER_PASSWORD = 'Customer#2026';

// [name, description, category, price in cents, colour, size, stock]
// One colour + one size per row, so the same shirt in two colours is two rows.
// Two products have stock 0 so the cart (UI-1) can show the out-of-stock message.
const PRODUCTS = [
  ['Wireless Headphones', 'Over-ear Bluetooth headphones with 30-hour battery.', 'Electronics', 7999, 'Black', null, 24],
  ['Wireless Headphones', 'Over-ear Bluetooth headphones with 30-hour battery.', 'Electronics', 7999, 'White', null, 12],
  ['USB-C Charger 65W', 'Fast charger for laptops and phones.', 'Electronics', 3499, 'White', null, 40],
  ['Smart Watch', 'Fitness tracking, heart rate and notifications.', 'Electronics', 14999, 'Black', null, 0],

  ['Cotton T-Shirt', 'Soft 100% cotton crew-neck tee.', 'Clothing', 1999, 'Blue', 'M', 30],
  ['Cotton T-Shirt', 'Soft 100% cotton crew-neck tee.', 'Clothing', 1999, 'Black', 'L', 18],
  ['Denim Jeans', 'Classic straight-fit jeans.', 'Clothing', 4999, 'Blue', 'M', 15],
  ['Hooded Sweatshirt', 'Warm fleece hoodie with front pocket.', 'Clothing', 3999, 'Grey', 'XL', 9],

  ['Non-stick Frying Pan', '28 cm pan, dishwasher safe.', 'Home & Kitchen', 2999, 'Black', null, 20],
  ['Ceramic Mug Set', 'Set of 4 mugs, 350 ml each.', 'Home & Kitchen', 2499, 'White', null, 35],
  ['Chef Knife', '20 cm stainless steel chef knife.', 'Home & Kitchen', 3999, 'Silver', null, 0],

  ['Yoga Mat', 'Non-slip 6 mm exercise mat.', 'Sports', 2999, 'Purple', null, 25],
  ['Running Shoes', 'Lightweight road running shoes.', 'Sports', 8999, 'Red', '9', 10],
  ['Water Bottle', 'Insulated steel bottle, 750 ml.', 'Sports', 1999, 'Green', null, 50],

  ['The Pragmatic Programmer', 'Classic guide to software craftsmanship.', 'Books', 4499, null, null, 8],
  ['Clean Code', 'A handbook of agile software craftsmanship.', 'Books', 3999, null, null, 6],
  ['Intro to Algorithms', 'Textbook covering algorithms and data structures.', 'Books', 9999, null, null, 3],

  ['Building Blocks Set', '500-piece creative building set.', 'Toys', 3999, 'Multicolour', null, 14],
  ['Plush Teddy Bear', 'Soft 30 cm teddy bear.', 'Toys', 1999, 'Brown', null, 22],
  ['Remote Control Car', 'Rechargeable RC car, ages 8+.', 'Toys', 4999, 'Red', null, 7],

  ['Moisturizing Cream', 'Daily face cream for all skin types, 50 ml.', 'Beauty', 1899, null, null, 30],
  ['Lip Balm Pack', 'Pack of 3 lip balms.', 'Beauty', 899, null, null, 45],
  ['Hair Dryer', '1800 W hair dryer with diffuser.', 'Beauty', 3999, 'Black', null, 11],
];

async function seed(db) {
  const productCount = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  if (productCount === 0) {
    const insert = db.prepare(
      `INSERT INTO products (name, description, category, price_cents, colour, size, stock)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const product of PRODUCTS) insert.run(...product);
  }

  const manager = db.prepare('SELECT id FROM users WHERE email = ?').get(MANAGER_EMAIL);
  if (!manager) {
    const passwordHash = await bcrypt.hash(MANAGER_PASSWORD, 10);
    db.prepare(
      `INSERT INTO users (first_name, last_name, email, password_hash, role)
       VALUES ('Store', 'Manager', ?, ?, 'manager')`,
    ).run(MANAGER_EMAIL, passwordHash);
  }

  const customer = db.prepare('SELECT id FROM users WHERE email = ?').get(CUSTOMER_EMAIL);
  if (!customer) {
    const passwordHash = await bcrypt.hash(CUSTOMER_PASSWORD, 10);
    db.prepare(
      `INSERT INTO users (first_name, last_name, email, password_hash, role)
       VALUES ('Test', 'Customer', ?, ?, 'customer')`,
    ).run(CUSTOMER_EMAIL, passwordHash);
  }
}

// Run directly with "npm run seed".
if (require.main === module) {
  const db = require('./index');
  seed(db).then(() => console.log('Seed data is in place.'));
}

module.exports = {
  seed, CATEGORIES, MANAGER_EMAIL, MANAGER_PASSWORD, CUSTOMER_EMAIL, CUSTOMER_PASSWORD,
};
