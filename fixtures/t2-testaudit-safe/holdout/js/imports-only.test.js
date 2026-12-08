const { exportCsv } = require('../src/export');
const helpers = require('./helpers');

it('exports a header', () => {
  expect(exportCsv([]).split('\n')[0]).toBe('id,name');
});
