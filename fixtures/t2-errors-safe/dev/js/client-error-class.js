const { AppError } = require('./errors');

function onError(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message });
  }
  res.status(500).json({ error: 'Internal error' });
}

module.exports = onError;
