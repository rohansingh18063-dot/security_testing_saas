'use strict';
const express = require('express');
const _ = require('lodash');
const { all, LIST_SQL } = require('../db');

const router = express.Router();

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

router.get('/', (req, res) => {
  all(LIST_SQL, [], (err, rows) => {
    if (err) return res.status(500).send('db error');
    res.json(rows);
  });
});

// Search products by name with a parameterized query.
router.get('/search', (req, res) => {
  const term = String(req.query.q || '');
  all('SELECT id, name, price FROM products WHERE name LIKE ?', ['%' + term + '%'], (err, rows) => {
    if (err) return res.status(500).send('db error');
    res.json(_.take(rows, 20));
  });
});

// Output is HTML-escaped before it is sent.
router.get('/notfound', (req, res) => {
  const name = escapeHtml(req.query.name || '');
  res.send('<h1>No product named ' + name + '</h1>');
});

module.exports = router;
