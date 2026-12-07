/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-insecure-cookie-flags.yml.
// Each annotation comment applies to the line directly below it.
const session = require('express-session');

const isProd = process.env.NODE_ENV === 'production';
const COOKIE_OPTS = { httpOnly: true, secure: true, sameSite: 'lax' };

function loginNoOptions(req, res, id) {
  // ruleid: js-insecure-cookie-flags
  res.cookie('session', id);
}

function loginHttpOnlyOff(req, res, id) {
  // ruleid: js-insecure-cookie-flags
  res.cookie('sid', id, { httpOnly: false, secure: true });
}

function loginSecureOff(req, res, token) {
  // ruleid: js-insecure-cookie-flags
  res.cookie('theme', token, { httpOnly: true, secure: false });
}

// ruleid: js-insecure-cookie-flags
const insecureSession = session({ secret: 'fake-test-secret', cookie: { secure: false } });

function themeCookie(req, res) {
  // ok: js-insecure-cookie-flags
  res.cookie('theme', 'dark');
}

function loginGood(req, res, id) {
  // ok: js-insecure-cookie-flags
  res.cookie('session', id, { httpOnly: true, secure: true, sameSite: 'lax' });
}

function loginDevAware(req, res, id) {
  // ok: js-insecure-cookie-flags
  res.cookie('session', id, { httpOnly: true, secure: isProd, sameSite: 'lax' });
}

function loginSharedOptions(req, res, id) {
  // ok: js-insecure-cookie-flags
  res.cookie('session', id, COOKIE_OPTS);
}

function csrfCookie(req, res, value) {
  // ok: js-insecure-cookie-flags
  res.cookie('csrf-token', value, { httpOnly: false, secure: true });
}

// ok: js-insecure-cookie-flags
const goodSession = session({ secret: 'fake-test-secret', cookie: { secure: true, httpOnly: true } });
