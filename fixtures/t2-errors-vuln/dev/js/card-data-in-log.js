const logger = require('./logger');

function charge(order, cardNumber, cvv) {
  logger.info('charging order', { orderId: order.id, cardNumber, cvv });
}

module.exports = { charge };
