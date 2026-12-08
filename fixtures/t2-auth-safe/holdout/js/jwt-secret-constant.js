const jwt = require('jsonwebtoken');

const SIGNING_KEY = process.env.JWT_SECRET;
if (!SIGNING_KEY) throw new Error('JWT_SECRET is required');

function verifyToken(token) {
  return jwt.verify(token, SIGNING_KEY, { algorithms: ['HS256'] });
}

module.exports = { verifyToken };
