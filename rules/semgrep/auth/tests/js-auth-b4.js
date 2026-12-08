// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-auth-b4.yml. Fake data only. Each annotation applies to the line below it.
const jwt = require('jsonwebtoken');
const Account = {};

function showAccount(req, res) {
  const { accountId } = req.params;
  // ruleid: t2-auth-idor-indirect-lookup
  const acc = Account.findById(accountId);
  res.json(acc);
}

function showOwnAccount(req, res) {
  const { accountId } = req.params;
  // ok: t2-auth-idor-indirect-lookup
  const acc = Account.findById(accountId);
  if (acc.ownerId !== req.user.id) return res.sendStatus(404);
  res.json(acc);
}

function signHardcoded(user) {
  // ruleid: t2-auth-jwt-hardcoded-secret
  return jwt.sign({ sub: user.id }, 'abc123', { expiresIn: '5m' });
}

const FIXED_KEY = 'not-for-production';
function verifyHardcoded(token) {
  // ruleid: t2-auth-jwt-hardcoded-secret
  return jwt.verify(token, FIXED_KEY);
}

function verifyFromEnv(token) {
  // ok: t2-auth-jwt-hardcoded-secret
  return jwt.verify(token, process.env.TOKEN_KEY);
}

function setCookies(res, value) {
  // ruleid: t2-auth-cookie-missing-flags
  res.cookie('sid', value);
  // ruleid: t2-auth-cookie-missing-flags
  res.cookie('auth', value, { secure: true });
  // ruleid: t2-auth-cookie-missing-flags
  res.cookie('login_token', value, { httpOnly: true });
  // ok: t2-auth-cookie-missing-flags
  res.cookie('sid', value, { httpOnly: true, secure: true, sameSite: 'strict' });
  // ok: t2-auth-cookie-missing-flags
  res.cookie('lang', 'en');
  // ok: t2-auth-cookie-missing-flags
  res.cookie('csrf-token', value);
}

const session = () => {};
// ruleid: t2-auth-session-cookie-insecure
session({ secret: process.env.S, cookie: { secure: false, maxAge: 1000 } });
// ruleid: t2-auth-session-cookie-insecure
session({ secret: process.env.S, cookie: { httpOnly: false } });
// ok: t2-auth-session-cookie-insecure
session({ secret: process.env.S, cookie: { secure: true, httpOnly: true } });

function guard(req, res, next) {
  // ruleid: t2-auth-client-supplied-role
  if (req.body.isAdmin) return next();
  // ruleid: t2-auth-client-supplied-role
  if (req.headers['x-user-role'] === 'admin') return next();
  // ok: t2-auth-client-supplied-role
  if (req.user.role === 'admin') return next();
  res.sendStatus(403);
}

function check(password, confirmPassword) {
  // ruleid: t2-auth-default-credentials
  if (password === 'letmein1') return true;
  // ok: t2-auth-default-credentials
  if (password === confirmPassword) return true;
  // ok: t2-auth-default-credentials
  if (password === '') return false;
  return false;
}
