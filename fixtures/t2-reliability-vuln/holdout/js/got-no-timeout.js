const got = require('got');

async function load(url) {
  return got(url).json();
}

module.exports = { load };
