const logger = require('./logger');

async function login(req, res) {
  const { email, password } = req.body;
  console.log('login attempt', email, password);
  res.sendStatus(204);
}

module.exports = { login };
