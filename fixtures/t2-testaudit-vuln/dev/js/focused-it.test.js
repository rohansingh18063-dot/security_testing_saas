const { add } = require('../src/math');

describe('add', () => {
  it.only('adds two numbers', () => {
    expect(add(1, 2)).toBe(3);
  });

  it('adds negatives', () => {
    expect(add(-1, -2)).toBe(-3);
  });
});
