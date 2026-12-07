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




router.post('/token', (req, res) => {
  res.json({ t: jwt.sign({ sub: req.body.user }, null, { algorithm: 'none' }) });
});




router.get('/me', (req, res) => {
  const claims = jwt.decode(req.get('authorization').slice(7));
  res.json({ user: claims.sub });
});




const verifyOpts = { algorithms: ['none', 'HS256'] };
router.get('/me2', (req, res) => {
  const claims = jwt.verify(req.get('authorization').slice(7), process.env.JWT_SECRET, verifyOpts);
  res.json({ user: claims.sub });
});

module.exports = router;
