/**
 * Minimal, dependency-free PDF 1.4 writer. See DESIGN.md for why this exists instead of a headless browser.
 *
 * Properties that matter for a security report:
 *  - Deterministic: no clock, no random ids, no compression, objects in a fixed order. The same input gives the same
 *    bytes (the only date is the one the caller passes, taken from the manifest).
 *  - Inert: only the 14 standard fonts by name (nothing embedded, nothing fetched), no links, no JavaScript, no
 *    actions, no attachments, no forms, no images. A reader cannot be made to touch the network by the content.
 *  - Text-only and ASCII-only: every character outside printable ASCII becomes '?', so a string's length is its byte
 *    length (xref offsets stay trivially correct) and control characters or look-alike Unicode cannot be smuggled in.
 */

export const PAGE_W = 595; // A4 in PDF points
export const PAGE_H = 842;
export const MARGIN = 50;

export type Font = 'regular' | 'bold';
export type Rgb = readonly [number, number, number];

// Advance widths in 1/1000 em for printable ASCII 0x20..0x7E of Helvetica, from memory of the standard AFM.
// TODO(verify against the Helvetica AFM on first run): only used for line wrapping, never for security decisions.
// A small error just makes a line a bit shorter or longer than the margin; WRAP_SAFETY below absorbs it.
const HELV: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space ! " # $ % & ' ( ) * + , - . /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, // 0-9
  278, 278, 584, 584, 584, 556, 1015, // : ; < = > ? @
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, // A-Z
  278, 278, 278, 469, 556, 333, // [ \ ] ^ _ `
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, // a-z
  334, 260, 334, 584, // { | } ~
];
/** Bold is wider; instead of a second table, widen the regular widths (conservative: wraps slightly early). */
const BOLD_FACTOR = 1.1;
/** Wrap a little before the margin so a width-table error cannot push text past it. */
const WRAP_SAFETY = 0.97;

export function textWidth(s: string, size: number, font: Font): number {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 0x20 && c <= 0x7e ? HELV[c - 0x20]! : 556;
  }
  return ((w * size) / 1000) * (font === 'bold' ? BOLD_FACTOR : 1);
}

/** Printable ASCII only; tabs become a space, everything else '?'. Never throws. */
export function toPdfAscii(s: string): string {
  let out = '';
  for (const ch of String(s ?? '')) {
    const c = ch.codePointAt(0)!;
    if (c === 0x09) out += ' ';
    else if (c >= 0x20 && c <= 0x7e) out += ch;
    else out += '?';
  }
  return out;
}

/** Escape for a PDF literal string. Input must already be ASCII (toPdfAscii). */
function pdfString(s: string): string {
  return '(' + s.replace(/[\\()]/g, (m) => '\\' + m) + ')';
}

const num = (n: number): string => (Math.round(n * 100) / 100).toString();
const color = (c: Rgb): string => c.map(num).join(' ');

/** Splits ASCII text into lines no wider than maxWidth. Words longer than a line are hard-broken. */
export function wrapText(text: string, size: number, font: Font, maxWidth: number): string[] {
  const limit = maxWidth * WRAP_SAFETY;
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(' ')) {
      if (word === '') continue;
      const candidate = line === '' ? word : line + ' ' + word;
      if (textWidth(candidate, size, font) <= limit) {
        line = candidate;
        continue;
      }
      if (line !== '') lines.push(line);
      line = '';
      let rest = word;
      while (textWidth(rest, size, font) > limit) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size, font) > limit) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

/** One page's drawing operations. Coordinates: origin bottom-left, y grows upwards. */
export class PdfPage {
  readonly ops: string[] = [];

  fillRect(x: number, y: number, w: number, h: number, c: Rgb): void {
    this.ops.push(`${color(c)} rg ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
  }

  strokeRect(x: number, y: number, w: number, h: number, c: Rgb, lineWidth = 0.75): void {
    this.ops.push(`${color(c)} RG ${num(lineWidth)} w ${num(x)} ${num(y)} ${num(w)} ${num(h)} re S`);
  }

  line(x1: number, y1: number, x2: number, y2: number, c: Rgb, lineWidth = 0.5): void {
    this.ops.push(`${color(c)} RG ${num(lineWidth)} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`);
  }

  /** Draws one already-wrapped ASCII line with its baseline at y. */
  text(x: number, y: number, s: string, size: number, font: Font, c: Rgb): void {
    this.ops.push(
      `BT ${color(c)} rg /${font === 'bold' ? 'F2' : 'F1'} ${num(size)} Tf ${num(x)} ${num(y)} Td ${pdfString(toPdfAscii(s))} Tj ET`,
    );
  }
}

/** PDF date string D:YYYYMMDDHHmmSSZ from an ISO timestamp; a fixed epoch if the input is unusable (still deterministic). */
export function pdfDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'D:19700101000000Z';
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `D:${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

export interface PdfInfo {
  title: string;
  creationDateIso: string;
}

/**
 * Serialises pages to bytes. Object layout (fixed): 1 Catalog, 2 Pages, 3 Helvetica, 4 Helvetica-Bold, 5 Info,
 * then for page i: Page object (6+2i) and its content stream (7+2i). Every character is ASCII, so string length
 * equals byte length and the xref offsets are plain string offsets.
 */
export function serializePdf(pages: PdfPage[], info: PdfInfo): Buffer {
  if (pages.length === 0) throw new Error('A PDF needs at least one page');
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ');
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  // Standard 14 fonts are referenced by name, never embedded or fetched. WinAnsi covers the ASCII we emit.
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[5] =
    `<< /Title ${pdfString(toPdfAscii(info.title))} /Producer (audit-platform builtin-pdf) ` +
    `/CreationDate (${pdfDate(info.creationDateIso)}) >>`;
  pages.forEach((p, i) => {
    const content = p.ops.join('\n');
    objs[6 + 2 * i] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`;
    objs[7 + 2 * i] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let n = 1; n < objs.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xrefAt = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objs.length; n++) out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
