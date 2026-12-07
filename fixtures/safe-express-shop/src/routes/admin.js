'use strict';
const express = require('express');
const { execFile } = require('child_process');

const router = express.Router();

// Only these hosts may be pinged. We never use exec() or eval() with user input.
const ALLOWED_HOSTS = new Set(['db.internal', 'cache.internal', 'localhost']);

router.get('/ping', (req, res) => {
  const host = String(req.query.host || '');
  if (!ALLOWED_HOSTS.has(host)) {
    return res.status(400).send('host not allowed');
  }
  execFile('ping', ['-c', '1', host], (err, stdout) => {
    res.type('text/plain').send(stdout || String(err));
  });
});

// Discount formulas are chosen from a fixed table, not evaluated.
const DISCOUNTS = { none: (p) => p, tenPercent: (p) => p * 0.9 };

router.post('/discount', (req, res) => {
  const fn = DISCOUNTS[req.body.name];
  if (!fn) return res.status(400).send('unknown discount');
  res.json({ result: fn(Number(req.body.price) || 0) });
});

module.exports = router;
