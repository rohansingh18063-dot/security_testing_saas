'use strict';
// Entry point for the safe shop fixture.
const express = require('express');
const config = require('./src/config');
const productsRouter = require('./src/routes/products');
const adminRouter = require('./src/routes/admin');
const authRouter = require('./src/routes/auth');

const app = express();
app.use(express.urlencoded({ extended: false }));

app.get('/', (req, res) => {
  res.type('text/plain').send('Welcome to the shop');
});

app.use('/products', productsRouter);
app.use('/admin', adminRouter);
app.use('/auth', authRouter);

app.listen(config.port, () => {
  console.log('shop listening on ' + config.port);
});
