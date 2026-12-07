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




router.post('/password-reset-safe', (req, res) => {
  const token = crypto.randomBytes(32).toString('hex');
  resets.save(req.body.email, token);
  res.sendStatus(202);
});




router.get('/retry-delay', (req, res) => {
  const jitterMs = Math.floor(Math.random() * 250);
  res.json({ jitterMs });
});

module.exports = router;
