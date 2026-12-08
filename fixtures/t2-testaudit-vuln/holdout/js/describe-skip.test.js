const { fmt } = require('../src/fmt');

describe.skip('fmt', () => {
  it('formats', () => {
    expect(fmt(1)).toBe('1.00');
  });
});
