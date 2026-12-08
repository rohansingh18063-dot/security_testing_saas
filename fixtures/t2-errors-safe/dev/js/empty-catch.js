const cache = require('./cache');
const logger = require('./logger');

async function warm(key) {
  try {
    await cache.set(key, 1);
  } catch (e) {
    logger.warn({ err: e }, 'cache warm failed');
  }
}

module.exports = { warm };
