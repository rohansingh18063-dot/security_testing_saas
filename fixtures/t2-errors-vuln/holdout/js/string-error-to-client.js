module.exports = function onError(err, req, res, next) {
  res.status(500).send(String(err));
};
