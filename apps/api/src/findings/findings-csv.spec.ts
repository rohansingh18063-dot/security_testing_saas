import { escapeCsvCell, toCsv } from './findings-csv';

describe('escapeCsvCell', () => {
  it.each(['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tcmd', '\rcmd'])('neutralises formula starter %j with a leading apostrophe', (v) => {
    const out = escapeCsvCell(v);
    // A leading CR/newline forces quoting, so look past an optional opening quote.
    expect(out.replace(/^"/, '').startsWith("'")).toBe(true);
  });

  it('prefixes before quoting when the cell also needs quotes', () => {
    expect(escapeCsvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
  });

  it('quotes commas, quotes and newlines (RFC 4180) and doubles inner quotes', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('l1\nl2')).toBe('"l1\nl2"');
  });

  it('leaves plain text, numbers and null alone', () => {
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell(42)).toBe('42');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('does not touch a dash or equals sign that is not the first character', () => {
    expect(escapeCsvCell('a=b-c@d')).toBe('a=b-c@d');
  });
});

describe('toCsv', () => {
  it('writes a header, CRLF line endings and a trailing CRLF', () => {
    expect(toCsv(['a', 'b'], [['1', '=2']])).toBe("a,b\r\n1,'=2\r\n");
  });
});
