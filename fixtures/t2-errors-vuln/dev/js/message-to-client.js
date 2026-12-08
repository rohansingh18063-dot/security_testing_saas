const db = require('./db');

async function listOrders(req, res) {
  try {
    res.json(await db.query('SELECT * FROM orders WHERE user_id = $1', [req.user.id]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = { listOrders };
