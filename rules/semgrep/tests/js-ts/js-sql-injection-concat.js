/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-sql-injection-concat.yml.
// Each annotation comment applies to the line directly below it.
const express = require('express');
const db = require('./db');

const router = express.Router();
const LIST_SQL = 'SELECT id, name FROM products' + ' ORDER BY id';

router.get('/search', (req, res) => {
  const term = req.query.q || '';
  const sql = "SELECT id, name FROM products WHERE name LIKE '%" + term + "%'";
  // ruleid: js-sql-injection-concat
  db.all(sql, (err, rows) => res.json(rows));
});

router.get('/user/:id', (req, res) => {
  // ruleid: js-sql-injection-concat
  db.query(`SELECT * FROM users WHERE id = ${req.params.id}`, (err, rows) => res.json(rows));
});

router.post('/rename', (req, res) => {
  // ruleid: js-sql-injection-concat
  db.run("UPDATE users SET name = '" + req.body.name + "' WHERE id = 1");
  res.sendStatus(204);
});

router.get('/safe-bound', (req, res) => {
  // ok: js-sql-injection-concat
  db.query('SELECT * FROM users WHERE id = $1', [req.params.id], (err, rows) => res.json(rows));
});

router.get('/safe-like', (req, res) => {
  const term = String(req.query.q || '');
  // ok: js-sql-injection-concat
  db.all('SELECT id, name FROM products WHERE name LIKE ?', ['%' + term + '%'], (err, rows) => res.json(rows));
});

router.get('/safe-constant', (req, res) => {
  // ok: js-sql-injection-concat
  db.all(LIST_SQL, [], (err, rows) => res.json(rows));
});

router.get('/safe-number', (req, res) => {
  // ok: js-sql-injection-concat
  db.query('SELECT * FROM products LIMIT ' + Number(req.query.limit), (err, rows) => res.json(rows));
});
