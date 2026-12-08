/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-code-injection-eval.yml.
// Each annotation comment applies to the line directly below it.
const express = require('express');

const router = express.Router();
const SELF_TEST = '1 + 1';
const DISCOUNTS = { none: (p) => p, tenPercent: (p) => p * 0.9 };

router.post('/discount', (req, res) => {
  // ruleid: js-code-injection-eval
  const result = eval(req.body.formula);
  res.json({ result });
});

function runUserScript(code) {
  // ruleid: js-code-injection-eval
  return eval('(' + code + ')');
}

// Mentioning eval() or exec() in a comment must not be flagged.
function fixedTable(req, res) {
  const fn = DISCOUNTS[req.body.name];
  // ok: js-code-injection-eval
  res.json({ result: fn ? fn(10) : null });
}

function selfTest() {
  // ok: js-code-injection-eval
  return eval('1 + 1');
}

function selfTestConst() {
  // ok: js-code-injection-eval
  return eval(SELF_TEST);
}

function parseData(text) {
  // ok: js-code-injection-eval
  return JSON.parse(text);
}

const runner = eval;
function viaAlias(src) {
  // ruleid: js-code-injection-eval
  return runner("(" + src + ")");
}

function viaIndirect(src) {
  // ruleid: js-code-injection-eval
  return (0, eval)(src);
}

function aliasConstant() {
  // ok: js-code-injection-eval
  return runner("1 + 1");
}
