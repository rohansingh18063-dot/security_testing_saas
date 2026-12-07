'use strict';
// Tiny database helper; always uses parameterized queries.
const sqlite3 = require('sqlite3');
const config = require('./config');

const db = new sqlite3.Database(config.dbFile);

// Built from constants only; no user input is ever concatenated.
const LIST_COLUMNS = ['id', 'name', 'price'];
const LIST_SQL = 'SELECT ' + LIST_COLUMNS.join(', ') + ' FROM products LIMIT 20';

function all(sql, params, cb) {
  db.all(sql, params, cb);
}

module.exports = { db, all, LIST_SQL };
