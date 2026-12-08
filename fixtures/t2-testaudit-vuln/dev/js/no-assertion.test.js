const { createUser } = require('../src/users');

describe('users', () => {
  it('creates a user', async () => {
    const user = await createUser({ name: 'Ada' });
    console.log(user.id);
  });
});
