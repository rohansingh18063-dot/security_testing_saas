const jwt = require('jsonwebtoken');

const SIGNING_KEY = 'changeme';

function verifyToken(token) {
  return jwt.verify(token, SIGNING_KEY, { algorithms: ['HS256'] });
}

module.exports = { verifyToken };
