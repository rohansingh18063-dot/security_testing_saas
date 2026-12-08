const express = require('express');
const app = express();
const Invoice = require('./models/invoice');
const authenticate = require('./middleware/authenticate');

app.post('/api/invoices', authenticate, express.json(), async (req, res) => {
  const invoice = await Invoice.create({ ...req.body, owner: req.user.id });
  res.status(201).json(invoice);
});

app.listen(3000);
