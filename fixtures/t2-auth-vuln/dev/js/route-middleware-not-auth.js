const express = require('express');
const app = express();
const Invoice = require('./models/invoice');

app.post('/api/invoices', express.json(), async (req, res) => {
  const invoice = await Invoice.create(req.body);
  res.status(201).json(invoice);
});

app.listen(3000);
