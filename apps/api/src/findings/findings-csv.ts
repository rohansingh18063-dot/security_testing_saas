/**
 * CSV helpers for the findings export.
 * Cells that a spreadsheet could interpret as a formula (first char = + - @ TAB CR) get a leading
 * apostrophe so they are shown as text. Cells are then quoted per RFC 4180 when needed.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'string' ? value : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // CRLF line endings per RFC 4180.
  return [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n';
}
