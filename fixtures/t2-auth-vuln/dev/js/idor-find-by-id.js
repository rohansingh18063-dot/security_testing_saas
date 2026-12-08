const Document = require('../models/document');

async function getDocument(req, res) {
  const doc = await Document.findById(req.params.id);
  if (!doc) return res.sendStatus(404);
  res.json(doc);
}

module.exports = { getDocument };
