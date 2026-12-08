const express = require('express');
const app = express();

app.get('/health', (req, res) => res.send('ok'));
app.get('/orders', async (req, res) => res.json(await require('./orders').all()));

app.listen(3000);
