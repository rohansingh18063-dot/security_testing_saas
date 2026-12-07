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




router.get('/download', (req, res) => {
  const name = req.query.file;
  const data = fs.readFileSync(path.join('/srv/uploads', name));
  res.send(data);
});




function resolveUpload(n) {
  return '/srv/uploads/' + n;
}
router.get('/preview/:name', (req, res) => {
  const target = resolveUpload(req.params.name);
  res.sendFile(target);
});

module.exports = router;
