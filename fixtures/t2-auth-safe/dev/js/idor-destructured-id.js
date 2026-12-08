const Invoice = require('../models/invoice');

module.exports = async function showInvoice(req, res) {
  const { id } = req.params;
  const invoice = await Invoice.findById(id);
  if (!invoice || invoice.ownerId !== req.user.id) return res.sendStatus(404);
  res.json({ number: invoice.number, total: invoice.total });
};
