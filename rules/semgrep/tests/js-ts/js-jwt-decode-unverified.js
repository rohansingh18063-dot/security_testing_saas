// Test cases for rules/semgrep/js-ts/js-jwt-decode-unverified.yml (own snippets).
const jwt = require("jsonwebtoken");
const express = require("express");
const app = express();

app.get("/who", (req, res) => {
  const raw = req.headers.authorization.split(" ")[1];
  // ruleid: js-jwt-decode-unverified
  const claims = jwt.decode(raw);
  res.json({ user: claims.sub });
});

app.get("/who2", (req, res) => {
  // ruleid: js-jwt-decode-unverified
  const claims = jwt.decode(req.get("authorization").slice(7));
  res.json({ user: claims.sub });
});

app.get("/ok1", (req, res) => {
  // ok: js-jwt-decode-unverified
  const claims = jwt.verify(req.get("authorization").slice(7), process.env.JWT_KEY, { algorithms: ["HS256"] });
  res.json({ user: claims.sub });
});

function okOwnToken(t) {
  // ok: js-jwt-decode-unverified
  return jwt.decode(t).exp;
}
