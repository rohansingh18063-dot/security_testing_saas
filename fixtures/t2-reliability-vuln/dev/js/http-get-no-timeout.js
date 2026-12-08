const https = require('https');

function ping(url, cb) {
  https.get(url, (res) => cb(res.statusCode));
}

module.exports = { ping };
