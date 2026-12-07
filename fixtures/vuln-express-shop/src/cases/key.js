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




const KEY = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const IV = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
router.post('/encrypt', (req, res) => {
  const c = crypto.createCipheriv('aes-128-cbc', KEY, IV);
  res.send(Buffer.concat([c.update(req.body.text), c.final()]));
});




const cfg = { k: '0f1e2d3c4b5a69788796a5b4c3d2e1f0' };
router.post('/encrypt2', (req, res) => {
  const key = Buffer.from(cfg.k, 'hex');
  const c = crypto.createCipheriv('aes-128-ecb', key, null);
  res.send(Buffer.concat([c.update(req.body.text), c.final()]));
});

module.exports = router;
