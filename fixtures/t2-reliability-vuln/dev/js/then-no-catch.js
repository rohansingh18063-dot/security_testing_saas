const users = require('./users');

function warmUser(id) {
  users.load(id).then((u) => console.log('warmed', u.id));
}

module.exports = { warmUser };
