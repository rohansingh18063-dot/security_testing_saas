const jwt = require('jsonwebtoken');

function issue(user) {
  return jwt.sign({ sub: user.id }, 'secret', { expiresIn: '1h' });
}

module.exports = { issue };
