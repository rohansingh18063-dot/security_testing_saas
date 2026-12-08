const logger = require('./logger');

function onError(err, req, res, next) {
  const entry = { message: 'failed', detail: err.stack };
  logger.error(entry);
  res.status(500).json({ message: 'failed' });
}

module.exports = onError;
