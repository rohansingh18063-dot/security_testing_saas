const mailer = require('./mailer');
const logger = require('./logger');

function notify(user) {
  mailer.send(user.email, 'welcome').catch((err) => logger.error({ err }, 'welcome mail failed'));
}

module.exports = { notify };
