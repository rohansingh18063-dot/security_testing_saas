const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');

router.post('/admin/refund', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden' });
  }
  res.json({ refunded: req.body.orderId });
});

module.exports = router;
