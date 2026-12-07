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




router.post('/encrypt-safe', (req, res) => {
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(process.env.DATA_KEY_HEX, 'hex'), iv);
  res.send(Buffer.concat([iv, c.update(req.body.text), c.final(), c.getAuthTag()]));
});




router.post('/encrypt-derived', (req, res) => {
  const key = crypto.scryptSync(process.env.DATA_SECRET, crypto.randomBytes(16), 32);
  const c = crypto.createCipheriv('aes-256-gcm', key, crypto.randomBytes(12));
  res.send(c.update(req.body.text));
});

module.exports = router;
