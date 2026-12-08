const { bill } = require('../src/billing');

describe('billing', () => {
  it('bills', () => {
    expect(bill(2)).toBe(2);
  });
});
