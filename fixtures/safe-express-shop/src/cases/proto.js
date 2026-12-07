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




function safeMerge(target, src) {
  for (const k of Object.keys(src)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    target[k] = src[k];
  }
  return target;
}
router.post('/settings/safe', (req, res) => res.json(safeMerge(Object.create(null), req.body)));




router.post('/settings/pick', (req, res) => {
  const cfg = _.pick(req.body, ['theme', 'lang']);
  res.json(cfg);
});




router.get('/settings/defaults', (req, res) => {
  res.json(_.merge({}, DEFAULT_A, DEFAULT_B));
});

module.exports = router;
