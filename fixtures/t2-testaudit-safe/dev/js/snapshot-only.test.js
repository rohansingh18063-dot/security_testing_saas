const { render } = require('../src/widget');

describe('widget', () => {
  it('renders the title', () => {
    const out = render({ title: 'x' });
    expect(out.title).toBe('x');
    expect(out).toMatchSnapshot();
  });
});
