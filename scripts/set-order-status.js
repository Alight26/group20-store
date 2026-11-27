// REP-1: move an order to a new status from the terminal (handy for testing). Managers normally
// use the Orders page in the Manager Panel (/manager/orders).
//   npm run order-status -- G20-3 Shipped
//   npm run order-status -- 3 "Out for Delivery"
// Statuses: Placed, Processing, Shipped, Out for Delivery, Delivered.
const { setStatus } = require('../lib/orders');

const [orderArg = '', ...statusWords] = process.argv.slice(2);
const orderId = Number(orderArg.replace(/^#?G20-/i, ''));
const status = statusWords.join(' ');

if (!Number.isInteger(orderId) || orderId < 1 || !status) {
  console.error('Usage: npm run order-status -- <order number, e.g. G20-3> <status>');
  process.exit(1);
}
const problem = setStatus(orderId, status);
if (problem) {
  console.error(problem);
  process.exit(1);
}
console.log(`Order G20-${orderId} is now "${status}".`);
