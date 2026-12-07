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




router.post('/login-mongo-safe', async (req, res) => {
  const user = await db.collection('users').findOne({ email: String(req.body.email), password: String(req.body.password) });
  res.json({ ok: !!user });
});




function buildFilterSafe(body) {
  if (typeof body.owner !== 'string' || typeof body.tag !== 'string') throw new Error('bad input');
  return { owner: body.owner, tag: body.tag };
}
router.post('/search-mongo-safe', async (req, res) => {
  const docs = await db.collection('notes').find(buildFilterSafe(req.body)).toArray();
  res.json(docs);
});

module.exports = router;
