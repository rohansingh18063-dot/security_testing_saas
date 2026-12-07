'use strict';
const express = require('express');
const config = require('../config');

const router = express.Router();

// Login form. "password" here is only a form field name, not a credential.
router.get('/login', (req, res) => {
  res.type('html').send(
    '<form method="post" action="/auth/login">' +
      '<input name="username"><input type="password" name="password">' +
      '<button>Sign in</button></form>'
  );
});

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password || !config.jwtSecret) {
    return res.status(400).send('invalid request');
  }
  // Real code would verify a password hash and sign a token with config.jwtSecret.
  res.status(501).send('not implemented in fixture');
});

module.exports = router;
