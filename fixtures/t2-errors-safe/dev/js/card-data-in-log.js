const logger = require('./logger');

function charge(order, cardNumber, cvv) {
  logger.info('charging order', { orderId: order.id, last4: cardNumber.slice(-4) });
}

module.exports = { charge };
