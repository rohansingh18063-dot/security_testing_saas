'use strict';
// Entry point for the vulnerable shop fixture.
const express = require('express');
const config = require('./src/config');
const productsRouter = require('./src/routes/products');
const adminRouter = require('./src/routes/admin');

const app = express();
app.use(express.urlencoded({ extended: false }));

app.get('/', (req, res) => {
  res.type('text/plain').send('Welcome to the shop');
});

app.use('/products', productsRouter);
app.use('/admin', adminRouter);

app.listen(config.port, () => {
  console.log('shop listening on ' + config.port);
});
