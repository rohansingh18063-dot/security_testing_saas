const mailer = require('./mailer');

function notify(user) {
  mailer.send(user.email, 'welcome').catch(() => {});
}

module.exports = { notify };
