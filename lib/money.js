// Prices are stored in whole cents (7999) so sums are exact; only pages show dollars ($79.99).
// Available in every view as formatPrice(cents) (see app.js).
function formatPrice(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

module.exports = { formatPrice };
