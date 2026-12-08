// Test cases for rules/semgrep/js-ts/js-insecure-deserialization.yml (own snippets).
const yaml = require("js-yaml");
const serialize = require("node-serialize");
const express = require("express");
const app = express();

app.post("/a", (req, res) => {
  // ruleid: js-insecure-deserialization
  const obj = serialize.unserialize(req.body.state);
  res.json(obj);
});

app.post("/b", (req, res) => {
  const { blob } = req.body;
  // ruleid: js-insecure-deserialization
  const obj = unserialize(blob);
  res.json(obj);
});

app.post("/c", (req, res) => {
  // ruleid: js-insecure-deserialization
  const doc = yaml.load(req.body.text, { schema: yaml.DEFAULT_FULL_SCHEMA });
  res.json(doc);
});

app.post("/ok1", (req, res) => {
  // ok: js-insecure-deserialization
  const doc = yaml.load(req.body.text, { schema: yaml.CORE_SCHEMA });
  res.json(doc);
});

app.post("/ok2", (req, res) => {
  // ok: js-insecure-deserialization
  const data = settingsSchema.parse(JSON.parse(req.body.state));
  res.json(data);
});

app.get("/ok3", (req, res) => {
  // ok: js-insecure-deserialization
  const doc = yaml.load(require("fs").readFileSync("./config.yml", "utf8"));
  res.json(doc);
});
