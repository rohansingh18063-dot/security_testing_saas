const jwt = require('jsonwebtoken');

function login(user) {
  const token = jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '15m' });
  return { token };
}

module.exports = { login };
