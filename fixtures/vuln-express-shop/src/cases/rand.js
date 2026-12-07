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




router.post('/password-reset', (req, res) => {
  const token = Math.random().toString(36).slice(2);
  resets.save(req.body.email, token);
  res.sendStatus(202);
});




const rnd = Math.random;
function newSessionId() {
  return 'sess_' + String(rnd()).slice(2);
}
router.post('/session/new', (req, res) => res.json({ id: newSessionId() }));

module.exports = router;
