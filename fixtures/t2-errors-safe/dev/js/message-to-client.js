const db = require('./db');
const logger = require('./logger');

async function listOrders(req, res) {
  try {
    res.json(await db.query('SELECT * FROM orders WHERE user_id = $1', [req.user.id]));
  } catch (err) {
    logger.error({ err }, 'listOrders failed');
    res.status(500).json({ error: 'Internal error' });
  }
}

module.exports = { listOrders };
