/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-code-injection-new-function.yml.
// Each annotation comment applies to the line directly below it.

function compile(req) {
  // ruleid: js-code-injection-new-function
  const fn = new Function(req.body.expression);
  return fn();
}

function compileWithArgs(op) {
  // ruleid: js-code-injection-new-function
  return new Function('a', 'b', 'return a ' + op + ' b');
}

function compileTemplate(userCode) {
  // ruleid: js-code-injection-new-function
  return new Function('x', `return ${userCode}`);
}

function addFixed() {
  // ok: js-code-injection-new-function
  return new Function('a', 'b', 'return a + b');
}

function emptyFixed() {
  // ok: js-code-injection-new-function
  return new Function('return 42');
}

function lookup(table, name) {
  // ok: js-code-injection-new-function
  return table[name] || null;
}
