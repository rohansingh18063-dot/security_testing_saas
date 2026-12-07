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




router.post('/calc', (req, res) => {
  res.json({ r: eval(req.body.expr) });
});




const evaluate = eval;
router.post('/calc2', (req, res) => {
  const code = `(${req.body.expr})`;
  res.json({ r: evaluate(code) });
});




router.post('/fn', (req, res) => {
  const f = new Function('x', 'return ' + req.body.body);
  res.json({ r: f(2) });
});

module.exports = router;
