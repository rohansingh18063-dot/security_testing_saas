const { fmt } = require('../src/fmt');

describe('fmt', () => {
  it('formats', () => {
    expect(fmt(1)).toBe('1.00');
  });
});
