const Document = require('../models/document');

async function getDocument(req, res) {
  const doc = await Document.findOne({ _id: req.params.id, owner: req.user.id });
  if (!doc) return res.sendStatus(404);
  res.json(doc);
}

module.exports = { getDocument };
