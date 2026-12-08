const { parse } = require('../src/parse');

describe('parse', () => {
  it('parses numbers', () => {
    expect(parse('42')).toBe(42);
  });
});
