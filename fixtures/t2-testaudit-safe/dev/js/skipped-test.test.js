const { total } = require('../src/cart');

describe('cart', () => {
  it.todo('applies the discount');

  it('sums prices', () => {
    expect(total([{ price: 10 }, { price: 5 }])).toBe(15);
  });
});
