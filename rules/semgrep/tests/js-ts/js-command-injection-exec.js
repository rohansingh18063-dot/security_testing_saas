/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-command-injection-exec.yml.
// Each annotation comment applies to the line directly below it.
const express = require('express');
const child_process = require('child_process');
const { exec, execSync, execFile } = child_process;

const router = express.Router();
const UPTIME_CMD = 'uptime';

router.get('/ping', (req, res) => {
  const host = req.query.host;
  // ruleid: js-command-injection-exec
  exec('ping -c 1 ' + host, (err, stdout) => res.send(stdout));
});

router.get('/log', (req, res) => {
  const ref = req.query.ref;
  // ruleid: js-command-injection-exec
  const out = execSync(`git log -1 ${ref}`);
  res.send(String(out));
});

router.get('/dns', (req, res) => {
  const cmd = 'nslookup ' + req.query.name;
  // ruleid: js-command-injection-exec
  child_process.exec(cmd, () => res.end());
});

router.get('/safe-literal', (req, res) => {
  // ok: js-command-injection-exec
  exec('ls -la', (err, stdout) => res.send(stdout));
});

router.get('/safe-constant', (req, res) => {
  // ok: js-command-injection-exec
  exec(UPTIME_CMD, (err, stdout) => res.send(stdout));
});

router.get('/safe-execfile', (req, res) => {
  const host = String(req.query.host || '');
  // ok: js-command-injection-exec
  execFile('ping', ['-c', '1', host], (err, stdout) => res.send(stdout));
});

function firstNumber(text) {
  const re = /\d+/;
  // ok: js-command-injection-exec
  return re.exec(text);
}
