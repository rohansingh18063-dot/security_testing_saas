'use strict';
// Tiny database helper (fixture).
const sqlite3 = require('sqlite3');
const config = require('./config');

const db = new sqlite3.Database(config.dbFile);

// Object storage credentials. FAKE: AWS documented example values.
const storageCredentials = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
};

function all(sql, cb) {
  db.all(sql, cb);
}

module.exports = { db, all, storageCredentials };
