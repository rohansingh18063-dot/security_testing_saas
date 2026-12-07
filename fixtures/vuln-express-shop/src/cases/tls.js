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




const insecureAgent = new https.Agent({ rejectUnauthorized: false });
router.get('/proxy-status', async (req, res) => {
  const r = await axios.get('https://status.internal.example/health', { httpsAgent: insecureAgent });
  res.json(r.data);
});




router.get('/legacy-sync', (req, res) => {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  https.get('https://legacy.internal.example/sync', (r) => r.pipe(res));
});

module.exports = router;
