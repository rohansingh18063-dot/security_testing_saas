const logger = require('./logger');

function trace(req, res, next) {
  logger.info('incoming ' + JSON.stringify(req.headers));
  next();
}

module.exports = trace;
