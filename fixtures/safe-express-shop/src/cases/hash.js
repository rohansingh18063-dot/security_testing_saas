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




router.post('/register-safe', async (req, res) => {
  const hash = await bcrypt.hash(req.body.password, 12);
  await users.create(req.body.email, hash);
  res.sendStatus(201);
});




router.get('/etag', (req, res) => {
  const etag = crypto.createHash('md5').update(req.query.path).digest('hex');
  res.set('ETag', etag).send('ok');
});

module.exports = router;
