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




router.post('/register', async (req, res) => {
  const hash = crypto.createHash('md5').update(req.body.password).digest('hex');
  await users.create(req.body.email, hash);
  res.sendStatus(201);
});




router.post('/register2', async (req, res) => {
  const hash = crypto.createHash('sha1').update(req.body.password + SALT).digest('hex');
  await users.create(req.body.email, hash);
  res.sendStatus(201);
});

module.exports = router;
