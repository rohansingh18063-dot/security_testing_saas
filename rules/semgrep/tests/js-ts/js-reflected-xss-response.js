/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-reflected-xss-response.yml.
// Each annotation comment applies to the line directly below it.
const express = require('express');

const router = express.Router();

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

router.get('/notfound', (req, res) => {
  const name = req.query.name || '';
  // ruleid: js-reflected-xss-response
  res.send('<h1>No product named ' + name + '</h1>');
});

router.get('/hello/:who', (req, res) => {
  // ruleid: js-reflected-xss-response
  res.write(`<p>Hello ${req.params.who}</p>`);
  res.end();
});

router.get('/error', (req, res) => {
  // ruleid: js-reflected-xss-response
  res.status(400).send('Bad value: ' + req.query.v);
});

router.get('/safe-escaped', (req, res) => {
  const name = escapeHtml(req.query.name || '');
  // ok: js-reflected-xss-response
  res.send('<h1>No product named ' + name + '</h1>');
});

router.get('/safe-constant', (req, res) => {
  // ok: js-reflected-xss-response
  res.send('<h1>Not found</h1>');
});

router.get('/safe-json', (req, res) => {
  // ok: js-reflected-xss-response
  res.json({ name: req.query.name });
});

router.get('/safe-number', (req, res) => {
  // ok: js-reflected-xss-response
  res.send('Page ' + Number(req.query.page));
});

router.get('/safe-plain-text', (req, res) => {
  const host = String(req.query.host || '');
  // ok: js-reflected-xss-response
  res.type('text/plain').send(host);
});

const fsx = require("fs");

const cryptox = require("crypto");
function okFileContents(req, res) {
  // ok: js-reflected-xss-response
  res.send(fsx.readFileSync("/srv/pages/" + String(req.query.page).replace(/[^a-z]/g, "")));
}
async function okRemoteBody(req, res) {
  const axios = require("axios");
  const r = await axios.get("https://api.example.test/items/" + encodeURIComponent(req.query.id));
  // ok: js-reflected-xss-response
  res.send(r.data);
}
function okCipherOutput(req, res) {
  const c = cryptox.createCipheriv("aes-256-gcm", KEY, IV);
  // ok: js-reflected-xss-response
  res.send(Buffer.concat([c.update(req.body.text), c.final()]));
}
