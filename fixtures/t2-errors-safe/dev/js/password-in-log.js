async function login(req, res) {
  const { email, password } = req.body;
  console.log('login attempt', email, password.length > 0);
  res.sendStatus(204);
}

module.exports = { login };
