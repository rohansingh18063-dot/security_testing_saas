/**
 * CSV helpers for the audit-log export (own copy so this module does not depend on another workstream's file).
 * Cells a spreadsheet could read as a formula (first char = + - @ TAB CR) get a leading apostrophe, then the cell is
 * quoted per RFC 4180 when it contains a quote, comma or line break.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'string' ? value : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
