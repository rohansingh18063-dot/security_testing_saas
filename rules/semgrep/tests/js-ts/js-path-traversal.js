// Test cases for rules/semgrep/js-ts/js-path-traversal.yml (own snippets).
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { readFile } = require("fs/promises");
const express = require("express");
const app = express();
const PAGES = { home: "home.html", about: "about.html" };
const BASE = path.resolve("/var/data");

app.get("/a", (req, res) => {
  // ruleid: js-path-traversal
  res.send(fs.readFileSync(path.join("/var/data", req.query.name)));
});

app.get("/b", async (req, res) => {
  const { doc } = req.params;
  // ruleid: js-path-traversal
  const txt = await fsp.readFile("/var/docs/" + doc, "utf8");
  res.send(txt);
});

function locate(n) {
  return path.resolve("/var/data", n);
}
app.get("/c", (req, res) => {
  const target = locate(req.params.n);
  // ruleid: js-path-traversal
  res.sendFile(target);
});

app.get("/d", (req, res) => {
  // ruleid: js-path-traversal
  res.download(`/var/exports/${req.query.f}`);
});

app.get("/e", async (req, res) => {
  // ruleid: js-path-traversal
  const b = await readFile(req.body.p);
  res.send(b);
});

app.post("/f", (req, res) => {
  // ruleid: js-path-traversal
  fs.createReadStream(path.join(BASE, req.body.file)).pipe(res);
});

app.get("/ok1", (req, res) => {
  // ok: js-path-traversal
  res.send(fs.readFileSync(path.join("/var/data", path.basename(req.query.name))));
});

app.get("/ok2", (req, res) => {
  const full = path.resolve(BASE, String(req.query.f));
  if (!full.startsWith(BASE + path.sep)) return res.sendStatus(400);
  // ok: js-path-traversal
  res.send(fs.readFileSync(full));
});

app.get("/ok3", (req, res) => {
  const page = PAGES[req.query.id];
  if (!page) return res.sendStatus(404);
  // ok: js-path-traversal
  res.sendFile(path.join("/var/pages", page));
});

app.get("/ok4", (req, res) => {
  // ok: js-path-traversal
  res.sendFile(req.params.file, { root: "/var/public" });
});

app.get("/ok5", (req, res) => {
  // ok: js-path-traversal
  res.send(fs.readFileSync("/var/data/fixed.txt"));
});
