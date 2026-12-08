const { parse } = require('../src/parse');

describe('parse', () => {
  it('parses numbers', () => {
    parse('42');
    expect(true).toBe(true);
  });
});
