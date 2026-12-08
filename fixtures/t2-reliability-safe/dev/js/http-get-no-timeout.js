const https = require('https');

function ping(url, cb) {
  https.get(url, { timeout: 4000 }, (res) => cb(res.statusCode));
}

module.exports = { ping };
