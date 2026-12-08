function onError(err, req, res, next) {
  const isProd = process.env.NODE_ENV === 'production';
  res.status(500).json({ error: 'failed', stack: isProd ? undefined : err.stack });
}

module.exports = onError;
