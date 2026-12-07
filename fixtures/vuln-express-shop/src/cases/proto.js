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




router.post('/settings/merge', (req, res) => {
  const cfg = _.merge({}, defaults, req.body);
  res.json(cfg);
});




function deepSet(target, src) {
  for (const k in src) {
    if (typeof src[k] === 'object') { target[k] = deepSet(target[k] || {}, src[k]); }
    else { target[k] = src[k]; }
  }
  return target;
}
router.post('/settings/deep', (req, res) => res.json(deepSet({}, req.body)));




router.post('/prefs', (req, res) => {
  const prefs = Object.assign({}, req.body.prefs, JSON.parse(req.body.extra));
  res.json(prefs);
});

module.exports = router;
