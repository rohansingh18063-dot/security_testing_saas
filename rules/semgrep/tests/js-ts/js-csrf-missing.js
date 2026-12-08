// Test cases for rules/semgrep/js-ts/js-csrf-missing.yml (own snippets).
const express = require("express");
const app = express();
const orders = require("./orders");

// ruleid: js-csrf-missing
app.post("/orders/cancel", (req, res) => {
  orders.cancel(req.session.userId, req.body.id);
  res.json({ ok: true });
});

// ruleid: js-csrf-missing
app.delete("/account", async (req, res) => {
  await orders.removeAll(req.cookies.uid);
  res.sendStatus(204);
});

// ok: js-csrf-missing
app.get("/orders", (req, res) => {
  res.json(orders.list(req.session.userId));
});

// ok: js-csrf-missing
app.post("/public/ping", (req, res) => {
  res.json({ pong: true });
});

// ok: js-csrf-missing
app.post("/orders/token-api", requireBearer, (req, res) => {
  orders.cancel(req.user.id, req.body.id);
  res.json({ ok: true });
});
