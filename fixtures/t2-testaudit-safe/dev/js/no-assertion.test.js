const { strictEqual } = require('node:assert');
const { createUser } = require('../src/users');
const { expectOk } = require('./helpers');

describe('users', () => {
  it('creates a user', async () => {
    const user = await createUser({ name: 'Ada' });
    expectOk(user);
    strictEqual(user.name, 'Ada');
  });
});
