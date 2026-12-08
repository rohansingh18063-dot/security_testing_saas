// Test cases for rules/semgrep/js-ts/js-nosql-injection.yml (own snippets).
const express = require("express");
const { ObjectId } = require("mongodb");
const app = express();

app.post("/login", async (req, res) => {
  // ruleid: js-nosql-injection
  const user = await db.collection("users").findOne({ name: req.body.name, pass: req.body.pass });
  res.json({ ok: !!user });
});

app.get("/items", async (req, res) => {
  // ruleid: js-nosql-injection
  const rows = await Item.find(req.query).limit(20);
  res.json(rows);
});

app.post("/lookup", async (req, res) => {
  const { owner } = req.body;
  // ruleid: js-nosql-injection
  const rows = await db.collection("docs").find({ owner }).toArray();
  res.json(rows);
});

function buildQuery(b) {
  return { kind: b.kind, status: b.status };
}
app.post("/q", async (req, res) => {
  // ruleid: js-nosql-injection
  res.json(await Doc.find(buildQuery(req.body)));
});

app.post("/where", async (req, res) => {
  // ruleid: js-nosql-injection
  res.json(await Doc.find({ $where: "this.owner == '" + req.body.owner + "'" }));
});

app.post("/ok1", async (req, res) => {
  // ok: js-nosql-injection
  const user = await db.collection("users").findOne({ name: String(req.body.name) });
  res.json({ ok: !!user });
});

app.get("/ok2", async (req, res) => {
  // ok: js-nosql-injection
  res.json(await Item.findOne({ _id: new ObjectId(req.query.id) }));
});

app.post("/ok3", async (req, res) => {
  const body = schema.parse(req.body);
  // ok: js-nosql-injection
  res.json(await Doc.find({ owner: body.owner }));
});

app.post("/ok4", async (req, res) => {
  const { owner } = req.body;
  if (typeof owner !== "string") throw new Error("bad");
  // ok: js-nosql-injection
  res.json(await Doc.find({ owner }));
});

app.get("/ok5", async (req, res) => {
  // ok: js-nosql-injection
  res.json(await Doc.find({ owner: req.session.userId }));
});

app.get("/ok6/:id", async (req, res) => {
  // ok: js-nosql-injection
  res.json(await Doc.findOne({ slug: req.params.id }));
});
