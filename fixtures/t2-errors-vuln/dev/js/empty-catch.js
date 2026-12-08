const cache = require('./cache');

async function warm(key) {
  try {
    await cache.set(key, 1);
  } catch (e) {}
}

module.exports = { warm };
