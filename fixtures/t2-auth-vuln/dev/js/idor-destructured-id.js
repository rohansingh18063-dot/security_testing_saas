const Invoice = require('../models/invoice');

module.exports = async function showInvoice(req, res) {
  const { id } = req.params;
  const invoice = await Invoice.findById(id);
  res.json({ number: invoice.number, total: invoice.total });
};
