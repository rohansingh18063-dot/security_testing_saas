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




const pinnedAgent = new https.Agent({ rejectUnauthorized: true, ca: fs.readFileSync('/etc/ssl/internal-ca.pem') });
router.get('/proxy-status-safe', async (req, res) => {
  const r = await axios.get('https://status.internal.example/health', { httpsAgent: pinnedAgent });
  res.json(r.data);
});




const verify = process.env.TLS_VERIFY !== 'false';
router.get('/legacy-sync-safe', (req, res) => {
  https.get('https://legacy.internal.example/sync', { rejectUnauthorized: true }, (r) => r.pipe(res));
});

module.exports = router;
