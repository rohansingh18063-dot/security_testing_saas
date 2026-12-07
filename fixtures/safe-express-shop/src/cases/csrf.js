'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const https = require('https');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const yaml = require('js-yaml');
const serialize = require('node-serialize');
const libxmljs = require('libxmljs');
const _ = require('lodash');
const csurf = require('csurf');
const bcrypt = require('bcrypt');
const escapeHtml = require('escape-html');
const mathjs = require('mathjs');
const { db, accounts, users, resets, User } = require('../db');
const router = express.Router();




const csrfProtection = csurf({ cookie: true });
router.post('/transfer-protected', csrfProtection, (req, res) => {
  const { to, amount } = req.body;
  accounts.move(req.session.user, to, amount);
  res.json({ ok: true });
});




router.post('/email/change-protected', (req, res) => {
  if (req.get('x-requested-with') !== 'fetch') return res.sendStatus(403);
  users.setEmail(req.session.user, req.body.email);
  res.redirect('/account');
});

module.exports = router;
