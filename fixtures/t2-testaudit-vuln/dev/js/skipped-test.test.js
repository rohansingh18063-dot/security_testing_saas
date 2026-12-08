const { total } = require('../src/cart');

describe('cart', () => {
  it.skip('applies the discount', () => {
    expect(total([{ price: 10 }], 'SAVE5')).toBe(5);
  });
});
