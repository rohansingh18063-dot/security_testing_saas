const bcrypt = require('bcrypt');
const Users = require('../models/user');

async function login(req, res) {
  const { username, password } = req.body;
  const user = await Users.findOne({ username });
  if (user && (await bcrypt.compare(password, user.passwordHash))) {
    return res.json({ token: 'x' });
  }
  res.sendStatus(401);
}

module.exports = { login };
