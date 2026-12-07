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




router.get('/ping', (req, res) => {
  cp.exec('ping -c 1 ' + req.query.host, (e, out) => res.send(out));
});




const run = cp.exec;
router.get('/lookup', (req, res) => {
  run(`nslookup ${req.query.name}`, (e, out) => res.send(out));
});




router.get('/zip', (req, res) => {
  const out = cp.execSync('tar czf /tmp/a.tgz ' + req.query.dir);
  res.send(out);
});

module.exports = router;
