/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-weak-password-hash.yml.
// Each annotation comment applies to the line directly below it.
const crypto = require('crypto');
const { createHash } = require('crypto');
const md5 = require('md5');

function hashPasswordMd5(password) {
  // ruleid: js-weak-password-hash
  return crypto.createHash('md5').update(password).digest('hex');
}

function hashPasswordSha1(req) {
  // ruleid: js-weak-password-hash
  return createHash('sha1').update(req.body.password + 'static-salt').digest('hex');
}

function hashPasswordHelper(userPassword) {
  // ruleid: js-weak-password-hash
  return md5(userPassword);
}

function etagFor(fileBuffer) {
  // ok: js-weak-password-hash
  return crypto.createHash('md5').update(fileBuffer).digest('hex');
}

function cacheKey(payload) {
  // ok: js-weak-password-hash
  return createHash('sha1').update(JSON.stringify(payload)).digest('hex');
}

function hashPasswordPlainSha2(password) {
  // ruleid: js-weak-password-hash
  return crypto.createHash('sha256').update(password).digest('hex');
}

function contentDigest(body) {
  // ok: js-weak-password-hash
  return crypto.createHash('sha256').update(body).digest('hex');
}

function checksum(content) {
  // ok: js-weak-password-hash
  return md5(content);
}
