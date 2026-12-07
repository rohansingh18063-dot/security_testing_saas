/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-dom-xss-innerhtml.yml (browser code).
// Each annotation comment applies to the line directly below it.
const DOMPurify = require('dompurify');

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function showHash(el) {
  // ruleid: js-dom-xss-innerhtml
  el.innerHTML = location.hash.slice(1);
}

function showSearch() {
  // ruleid: js-dom-xss-innerhtml
  document.write('<p>You searched for ' + window.location.search + '</p>');
}

function showReferrer(el) {
  const from = document.referrer;
  // ruleid: js-dom-xss-innerhtml
  el.insertAdjacentHTML('beforeend', '<a href="' + from + '">back</a>');
}

function setStatic(el) {
  // ok: js-dom-xss-innerhtml
  el.innerHTML = '<b>static text</b>';
}

function showHashAsText(el) {
  // ok: js-dom-xss-innerhtml
  el.textContent = location.hash;
}

function showHashCleaned(el) {
  // ok: js-dom-xss-innerhtml
  el.innerHTML = DOMPurify.sanitize(location.hash);
}

function showHashEscaped(el) {
  // ok: js-dom-xss-innerhtml
  el.innerHTML = escapeHtml(location.search);
}
