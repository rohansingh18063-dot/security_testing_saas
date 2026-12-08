function onError(err, req, res, next) {
  const body = { message: 'failed', detail: err.stack };
  res.status(500).json(body);
}

module.exports = onError;
