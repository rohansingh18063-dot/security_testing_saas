// Test cases for rules/semgrep/js-ts/js-mass-assignment.yml (own snippets).
const express = require("express");
const app = express();

app.post("/a", async (req, res) => {
  // ruleid: js-mass-assignment
  const acct = await Account.create(req.body);
  res.json(acct);
});

app.put("/b/:id", async (req, res) => {
  // ruleid: js-mass-assignment
  const acct = await Account.findByIdAndUpdate(req.params.id, req.body, { new: true });
  res.json(acct);
});

app.post("/c", async (req, res) => {
  const payload = req.body;
  // ruleid: js-mass-assignment
  await orders.insertOne(payload);
  res.sendStatus(201);
});

app.patch("/d", async (req, res) => {
  const patch = await req.json();
  // ruleid: js-mass-assignment
  const row = await prisma.member.update({ where: { id: 3 }, data: patch });
  res.json(row);
});

app.post("/e", async (req, res) => {
  // ruleid: js-mass-assignment
  const u = new Account(req.body);
  await u.save();
  res.json(u);
});

app.post("/f", async (req, res) => {
  const user = await Account.findById(req.session.uid);
  // ruleid: js-mass-assignment
  Object.assign(user, req.body);
  await user.save();
  res.json(user);
});

app.post("/g", async (req, res) => {
  // ruleid: js-mass-assignment
  await Account.updateOne({ _id: req.session.uid }, { $set: req.body });
  res.sendStatus(204);
});

app.post("/ok1", async (req, res) => {
  // ok: js-mass-assignment
  const acct = await Account.create({ name: req.body.name, email: req.body.email });
  res.json(acct);
});

app.put("/ok2", async (req, res) => {
  const { name, bio } = req.body;
  // ok: js-mass-assignment
  const acct = await Account.findByIdAndUpdate(req.session.uid, { name, bio });
  res.json(acct);
});

app.post("/ok3", async (req, res) => {
  const data = accountSchema.parse(req.body);
  // ok: js-mass-assignment
  await prisma.member.create({ data });
  res.sendStatus(201);
});

app.post("/ok4", (req, res) => {
  // ok: js-mass-assignment
  const copy = Object.assign({}, req.body);
  res.json(copy);
});

app.post("/ok5", async (req, res) => {
  const body = req.body;
  // ok: js-mass-assignment
  await audit.log(body);
  res.sendStatus(204);
});
