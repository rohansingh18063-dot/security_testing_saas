'use strict';
// TEST-ONLY data. The token below is an obviously fake value used by unit tests.
const test = require('node:test');
const assert = require('node:assert');

const TEST_ONLY_TOKEN = 'test-only-token-not-a-real-credential';

test('fake token has the expected prefix', () => {
  assert.ok(TEST_ONLY_TOKEN.startsWith('test-only'));
});
