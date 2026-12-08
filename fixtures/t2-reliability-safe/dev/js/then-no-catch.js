const users = require('./users');

function warmUser(id) {
  users.load(id).then((u) => console.log('warmed', u.id)).catch((err) => console.error(err));
}

module.exports = { warmUser };
