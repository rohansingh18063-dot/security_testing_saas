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




router.post('/restore', (req, res) => {
  const obj = serialize.unserialize(req.body.blob);
  res.json(obj);
});




router.post('/load-config', (req, res) => {
  const cfg = yaml.load(req.body.text, { schema: yaml.DEFAULT_FULL_SCHEMA });
  res.json(cfg);
});

module.exports = router;
