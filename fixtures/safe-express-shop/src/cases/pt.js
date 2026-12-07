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




router.get('/download-checked', (req, res) => {
  const base = path.resolve('/srv/uploads');
  const full = path.resolve(base, String(req.query.file));
  if (!full.startsWith(base + path.sep)) return res.sendStatus(400);
  res.send(fs.readFileSync(full));
});




const DOCS = { logo: 'logo.png', terms: 'terms.pdf' };
router.get('/static-doc', (req, res) => {
  const f = DOCS[req.query.id];
  if (!f) return res.sendStatus(404);
  res.sendFile(path.join('/srv/docs', f));
});

module.exports = router;
