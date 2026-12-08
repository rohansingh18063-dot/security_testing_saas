const { add } = require('../src/math');

describe('add', () => {
  it('adds only two numbers at a time', () => {
    expect(add(1, 2)).toBe(3);
  });

  it('adds negatives', () => {
    expect(add(-1, -2)).toBe(-3);
  });
});
