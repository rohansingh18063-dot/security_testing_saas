'use strict';
const express = require('express');
const { exec } = require('child_process');
const { notifyOps } = require('../services/notify');

const router = express.Router();

// Ping a host to check connectivity from the server.
router.get('/ping', (req, res) => {
  const host = req.query.host;
  exec('ping -c 1 ' + host, (err, stdout) => {
    res.type('text/plain').send(stdout || String(err));
  });
});

// Evaluate a discount formula supplied by the admin UI.
router.post('/discount', (req, res) => {
  const result = eval(req.body.formula);
  notifyOps('discount evaluated');
  res.json({ result });
});

module.exports = router;
