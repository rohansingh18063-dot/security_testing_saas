// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-auth-routes.yml. Fake data only. Each annotation applies to the line below it.
const app = {};
const router = {};
const Order = {};
const requireAuth = () => {};

// ruleid: t2-auth-route-no-middleware
app.post("/orders", async (req, res) => {
  res.json({ ok: true });
});

// ruleid: t2-auth-route-no-middleware
router.delete("/orders/:id", (req, res) => {
  res.json({ ok: true });
});

// ok: t2-auth-route-no-middleware
app.post("/orders-protected", requireAuth, async (req, res) => {
  res.json({ ok: true });
});

// ok: t2-auth-route-no-middleware
app.post("/login", async (req, res) => {
  res.json({ ok: true });
});

// ok: t2-auth-route-no-middleware
app.get("/orders", (req, res) => {
  res.json([]);
});

// ok: t2-auth-route-no-middleware
app.post("/webhooks/stripe", (req, res) => {
  res.sendStatus(200);
});

app.get("/idor/:id", requireAuth, async (req, res) => {
  // ruleid: t2-auth-idor-shaped-lookup
  const order = await Order.findById(req.params.id);
  res.json(order);
});

app.get("/idor-sequelize/:id", requireAuth, async (req, res) => {
  // ruleid: t2-auth-idor-shaped-lookup
  const order = await Order.findOne({ where: { id: req.params.id } });
  res.json(order);
});

app.get("/mine/:id", requireAuth, async (req, res) => {
  // ok: t2-auth-idor-shaped-lookup
  const order = await Order.findById(req.params.id);
  if (order.ownerId !== req.user.id) return res.sendStatus(404);
  res.json(order);
});

app.get("/safe/:id", requireAuth, async (req, res) => {
  // ok: t2-auth-idor-shaped-lookup
  const order = await Order.findOne({ where: { id: 5, ownerId: req.user.id } });
  res.json(order);
});

// Middleware beside the handler: a body parser is not an auth check, an auth middleware is.
// ruleid: t2-auth-route-no-middleware
app.put("/prefs", express.json(), async (req, res) => {
  res.json({ ok: true });
});

// ok: t2-auth-route-no-middleware
app.put("/prefs-protected", express.json(), authenticate, async (req, res) => {
  res.json({ ok: true });
});
