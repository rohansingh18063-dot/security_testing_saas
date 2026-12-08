// Test cases for rules/semgrep/js-ts/js-prototype-pollution.yml (own snippets).
const _ = require("lodash");
const express = require("express");
const app = express();
const DEFAULTS = { theme: "light", lang: "en" };

app.post("/a", (req, res) => {
  // ruleid: js-prototype-pollution
  const cfg = _.merge({}, DEFAULTS, req.body);
  res.json(cfg);
});

app.post("/b", (req, res) => {
  const { patch } = req.body;
  // ruleid: js-prototype-pollution
  const cfg = _.defaultsDeep({}, patch, DEFAULTS);
  res.json(cfg);
});

app.post("/c", (req, res) => {
  const store = {};
  // ruleid: js-prototype-pollution
  _.set(store, req.body.path, req.body.value);
  res.json(store);
});

app.post("/d", (req, res) => {
  const store = {};
  const { group, name, value } = req.body;
  // ruleid: js-prototype-pollution
  store[group][name] = value;
  res.json(store);
});

app.post("/e", async (req, res) => {
  const data = await req.json();
  // ruleid: js-prototype-pollution
  res.json($.extend(true, {}, DEFAULTS, data));
});

app.get("/ok1", (req, res) => {
  // ok: js-prototype-pollution
  res.json(_.merge({}, DEFAULTS, { lang: "de" }));
});

app.post("/ok2", (req, res) => {
  const body = schema.parse(req.body);
  // ok: js-prototype-pollution
  res.json(_.merge({}, DEFAULTS, body));
});

app.post("/ok3", (req, res) => {
  // ok: js-prototype-pollution
  res.json(_.merge({}, DEFAULTS, _.pick(req.body, ["theme", "lang"])));
});

app.post("/ok4", (req, res) => {
  // ok: js-prototype-pollution
  res.json({ ...DEFAULTS, ...req.body });
});

app.post("/ok5", (req, res) => {
  const m = new Map();
  // ok: js-prototype-pollution
  m.set(req.body.key, req.body.value);
  res.sendStatus(204);
});

app.post("/f", (req, res) => {
  // ruleid: js-prototype-pollution
  const merged = Object.assign({}, DEFAULTS, JSON.parse(req.body.extra));
  res.json(merged);
});

app.post("/ok6", (req, res) => {
  // ok: js-prototype-pollution
  const merged = Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync("./extra.json", "utf8")));
  res.json(merged);
});
