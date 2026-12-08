async function login(req, res) {
  const { username, password } = req.body;
  if (username === 'admin' && password === 'admin') {
    return res.json({ token: 'x' });
  }
  res.sendStatus(401);
}

module.exports = { login };
