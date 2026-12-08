function startSession(res, token) {
  res.cookie('session', token);
  res.cookie('theme', 'dark');
}

module.exports = { startSession };
