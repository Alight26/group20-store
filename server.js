// Starts the store: npm start, then open http://localhost:3000
const app = require('./app');
const db = require('./db');
const { seed } = require('./db/seed');

const PORT = process.env.PORT || 3000;

// Adds the sample products and the manager account the first time (does nothing after that).
seed(db).then(() => {
  app.listen(PORT, () => {
    console.log(`Group 20 Store running at http://localhost:${PORT}`);
  });
});
