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




const ALLOWED = new Set(['api.partner.example', 'cdn.partner.example']);
router.get('/fetch-safe', async (req, res) => {
  const u = new URL(String(req.query.url));
  if (!ALLOWED.has(u.hostname)) return res.sendStatus(400);
  const r = await axios.get(u.toString());
  res.send(r.data);
});




router.get('/weather', async (req, res) => {
  const r = await axios.get('https://weather.example/v1', { params: { city: req.query.city } });
  res.json(r.data);
});

module.exports = router;
