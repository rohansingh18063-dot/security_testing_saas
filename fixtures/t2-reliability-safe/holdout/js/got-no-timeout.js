const got = require('got');

async function load(url) {
  return got(url, { timeout: { request: 5000 } }).json();
}

module.exports = { load };
