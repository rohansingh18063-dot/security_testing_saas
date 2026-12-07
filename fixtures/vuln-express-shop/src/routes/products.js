'use strict';
const express = require('express');
const _ = require('lodash');
const { all } = require('../db');

const router = express.Router();

// Search products by name.
router.get('/search', (req, res) => {
  const term = req.query.q || '';
  const sql = "SELECT id, name, price FROM products WHERE name LIKE '%" + term + "%'";
  all(sql, (err, rows) => {
    if (err) return res.status(500).send('db error');
    res.json(_.take(rows, 20));
  });
});

// Show a message page for a product.
router.get('/notfound', (req, res) => {
  const name = req.query.name || '';
  res.send('<h1>No product named ' + name + '</h1>');
});

module.exports = router;
