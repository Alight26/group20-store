// Opens the SQLite database (Node's built-in node:sqlite) and makes sure the tables exist.
// Other files use it with:  const db = require('../db');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// DB_PATH can point somewhere else; tests use ':memory:' (a throwaway database in RAM).
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'store.db');

if (dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON;');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

module.exports = db;
