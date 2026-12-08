// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-errors-b4.yml. Fake data only. Each annotation applies to the line below it.
const express = require('express');
const logger = { info() {}, error() {}, debug() {} };
class HttpError extends Error {}

function onFail(err, req, res) {
  // ruleid: t2-errors-error-message-to-client
  res.status(500).json({ detail: err.message });
}

function onValidation(err, req, res) {
  // ok: t2-errors-error-message-to-client
  res.status(400).json({ detail: err.message });
}

function onKnown(err, req, res) {
  if (err instanceof HttpError) {
    // ok: t2-errors-error-message-to-client
    return res.status(err.status).json({ detail: err.message });
  }
  res.status(500).json({ detail: 'Internal error' });
}

function stackViaVariable(err, req, res) {
  const out = { trace: err.stack };
  // ruleid: t2-errors-stack-to-client-indirect
  res.status(500).json(out);
}

function stackToLog(err, req, res) {
  const entry = { trace: err.stack };
  // ok: t2-errors-stack-to-client-indirect
  logger.error(entry);
  res.status(500).json({ ok: false });
}

function logCard(order, cardNumber, cvv) {
  // ruleid: t2-errors-secret-in-log-object
  logger.info('pay', { id: order.id, cardNumber });
  // ok: t2-errors-secret-in-log-object
  logger.info('pay', { id: order.id, last4: cardNumber.slice(-4) });
  // ok: t2-errors-secret-in-log-object
  logger.info('pay', { id: order.id, hasToken: true });
}

function logKeyIndirect(user) {
  const line = `key=${user.apiKey}`;
  // ruleid: t2-errors-secret-in-log-indirect
  logger.debug(line);
  const masked = `key=${user.apiKey.slice(0, 3)}`;
  // ok: t2-errors-secret-in-log-indirect
  logger.debug(masked);
}

const bare = express();
// ruleid: t2-errors-missing-error-handler
bare.listen(3000);

const guarded = express();
guarded.use((err, req, res, next) => res.status(500).send('x'));
// ok: t2-errors-missing-error-handler
guarded.listen(3001);
