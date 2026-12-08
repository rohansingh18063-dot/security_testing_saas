const logger = require('./logger');

function audit(user) {
  const line = `auth ${user.id} key=${user.apiKey.slice(0, 4)}...`;
  logger.debug(line);
}

module.exports = { audit };
