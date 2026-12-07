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




router.get('/ping-safe', (req, res) => {
  cp.execFile('ping', ['-c', '1', String(req.query.host)], (e, out) => res.send(out));
});




router.get('/lookup-safe', (req, res) => {
  if (!/^[a-z0-9.-]{1,63}$/.test(String(req.query.name))) return res.sendStatus(400);
  cp.execFile('nslookup', [req.query.name], (e, out) => res.send(out));
});




router.get('/uptime', (req, res) => {
  const out = cp.execSync('uptime');
  res.send(out);
});

module.exports = router;
