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




router.post('/profile-safe', async (req, res) => {
  const u = await User.findByIdAndUpdate(req.session.uid, { name: req.body.name, bio: req.body.bio }, { new: true });
  res.json(u);
});




router.post('/signup-safe', async (req, res) => {
  const u = await User.create(_.pick(req.body, ['email', 'name']));
  res.json(u);
});

module.exports = router;
