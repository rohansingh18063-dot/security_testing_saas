const { render } = require('../src/widget');

describe('widget', () => {
  it('renders', () => {
    expect(render({ title: 'x' })).toMatchSnapshot();
  });
});
