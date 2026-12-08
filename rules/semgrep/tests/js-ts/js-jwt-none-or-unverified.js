// Test cases for rules/semgrep/js-ts/js-jwt-none-or-unverified.yml (own snippets).
const jwt = require("jsonwebtoken");

function a(user) {
  // ruleid: js-jwt-none-or-unverified
  return jwt.sign({ sub: user }, "", { algorithm: "none" });
}

const OPTS = { algorithms: ["HS256", "none"] };
function b(t) {
  // ruleid: js-jwt-none-or-unverified
  return jwt.verify(t, process.env.JWT_KEY, { algorithms: ["none", "HS256"] });
}

function c(t) {
  // ruleid: js-jwt-none-or-unverified
  return jwt.verify(t, process.env.JWT_KEY, { algorithms: ["HS256"], ignoreExpiration: true });
}

function okSign(user) {
  // ok: js-jwt-none-or-unverified
  return jwt.sign({ sub: user }, process.env.JWT_KEY, { algorithm: "HS256", expiresIn: "10m" });
}

function okVerify(t) {
  // ok: js-jwt-none-or-unverified
  return jwt.verify(t, process.env.JWT_KEY, { algorithms: ["HS256"] });
}
