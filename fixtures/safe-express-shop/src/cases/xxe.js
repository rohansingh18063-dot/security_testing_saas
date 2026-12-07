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




router.post('/import-plain', (req, res) => {
  const doc = libxmljs.parseXml(req.body.xml);
  res.send(doc.root().text());
});




router.post('/import-noent-off', (req, res) => {
  const doc = libxmljs.parseXml(req.body.xml, { noent: false, nonet: true });
  res.send(doc.toString());
});

module.exports = router;
