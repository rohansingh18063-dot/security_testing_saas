// Test cases for rules/semgrep/js-ts/js-xxe-libxml.yml (own snippets).
const libxml = require("libxmljs2");
const { parseXmlString } = require("libxmljs");

function direct(xml) {
  // ruleid: js-xxe-libxml
  return libxml.parseXml(xml, { noent: true, nonet: false });
}

const OPTS = { dtdload: true, noblanks: true };
function viaConst(xml) {
  // ruleid: js-xxe-libxml
  return libxml.parseXmlString(xml, OPTS);
}

function bare(xml) {
  // ruleid: js-xxe-libxml
  return parseXmlString(xml, { noent: true });
}

function okDefault(xml) {
  // ok: js-xxe-libxml
  return libxml.parseXml(xml);
}

function okHardened(xml) {
  // ok: js-xxe-libxml
  return libxml.parseXml(xml, { noent: false, nonet: true, noblanks: true });
}
