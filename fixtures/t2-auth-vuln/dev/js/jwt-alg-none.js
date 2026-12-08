const jwt = require('jsonwebtoken');

function readToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256', 'none'] });
}

module.exports = { readToken };
