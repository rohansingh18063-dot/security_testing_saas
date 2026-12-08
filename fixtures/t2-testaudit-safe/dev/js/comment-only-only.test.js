const { run } = require('../src/job');

describe('job', () => {
  // it.only('is disabled while debugging')
  it('runs once', () => {
    expect(run('only-once')).toBe('done');
  });
});
