const logger = require('./logger');

function trace(req, res, next) {
  logger.info('incoming ' + req.headers['x-request-id']);
  next();
}

module.exports = trace;
