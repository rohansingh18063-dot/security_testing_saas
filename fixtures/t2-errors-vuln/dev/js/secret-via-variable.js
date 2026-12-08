const logger = require('./logger');

function audit(user) {
  const line = `auth ${user.id} key=${user.apiKey}`;
  logger.debug(line);
}

module.exports = { audit };
