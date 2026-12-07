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




router.post('/calc-safe', (req, res) => {
  res.json({ r: mathjs.evaluate(String(req.body.expr), {}) });
});




const OPS = { add: (a, b) => a + b, mul: (a, b) => a * b };
router.post('/calc-table', (req, res) => {
  const f = OPS[req.body.op];
  res.json({ r: f ? f(1, 2) : null });
});




router.get('/version-eval', (req, res) => {
  res.json({ r: eval('1 + 1') });
});

module.exports = router;
