// CWE -> OWASP Top 10 (2021) mapping. Source: the official OWASP Top 10:2021 "CWEs mapped" lists,
// limited to the CWEs our rules and scanners commonly emit. Not exhaustive; unmapped CWEs yield no tag
// (honest gap, never a guessed category).

export const OWASP_LABELS: Record<string, string> = {
  A01: 'A01:2021 Broken Access Control',
  A02: 'A02:2021 Cryptographic Failures',
  A03: 'A03:2021 Injection',
  A04: 'A04:2021 Insecure Design',
  A05: 'A05:2021 Security Misconfiguration',
  A06: 'A06:2021 Vulnerable and Outdated Components',
  A07: 'A07:2021 Identification and Authentication Failures',
  A08: 'A08:2021 Software and Data Integrity Failures',
  A09: 'A09:2021 Security Logging and Monitoring Failures',
  A10: 'A10:2021 Server-Side Request Forgery',
};

const CWE_TO_OWASP: Record<number, keyof typeof OWASP_LABELS> = {
  // A01 Broken Access Control
  22: 'A01', 23: 'A01', 35: 'A01', 200: 'A01', 201: 'A01', 284: 'A01', 285: 'A01', 352: 'A01', 359: 'A01',
  425: 'A01', 639: 'A01', 668: 'A01', 862: 'A01', 863: 'A01', 601: 'A01',
  // A02 Cryptographic Failures
  261: 'A02', 296: 'A02', 310: 'A02', 319: 'A02', 321: 'A02', 322: 'A02', 323: 'A02', 324: 'A02', 325: 'A02',
  326: 'A02', 327: 'A02', 328: 'A02', 329: 'A02', 330: 'A02', 331: 'A02', 335: 'A02', 336: 'A02', 337: 'A02',
  338: 'A02', 340: 'A02', 347: 'A02', 523: 'A02', 720: 'A02', 757: 'A02', 759: 'A02', 760: 'A02', 780: 'A02',
  818: 'A02', 916: 'A02',
  // A03 Injection
  20: 'A03', 74: 'A03', 75: 'A03', 77: 'A03', 78: 'A03', 79: 'A03', 80: 'A03', 83: 'A03', 87: 'A03', 88: 'A03',
  89: 'A03', 90: 'A03', 91: 'A03', 93: 'A03', 94: 'A03', 95: 'A03', 96: 'A03', 97: 'A03', 98: 'A03', 99: 'A03',
  100: 'A03', 113: 'A03', 116: 'A03', 138: 'A03', 184: 'A03', 470: 'A03', 471: 'A03', 564: 'A03', 610: 'A03',
  643: 'A03', 644: 'A03', 652: 'A03', 917: 'A03',
  // A04 Insecure Design
  73: 'A04', 183: 'A04', 209: 'A04', 213: 'A04', 235: 'A04', 256: 'A04', 257: 'A04', 266: 'A04', 269: 'A04',
  280: 'A04', 311: 'A04', 312: 'A04', 313: 'A04', 316: 'A04', 419: 'A04', 430: 'A04', 434: 'A04', 444: 'A04',
  451: 'A04', 472: 'A04', 501: 'A04', 522: 'A04', 525: 'A04', 539: 'A04', 579: 'A04', 598: 'A04', 602: 'A04',
  642: 'A04', 646: 'A04', 650: 'A04', 653: 'A04', 656: 'A04', 657: 'A04', 799: 'A04', 807: 'A04', 840: 'A04',
  841: 'A04', 927: 'A04', 1021: 'A04', 1173: 'A04',
  // A05 Security Misconfiguration
  2: 'A05', 11: 'A05', 13: 'A05', 15: 'A05', 16: 'A05', 260: 'A05', 315: 'A05', 520: 'A05', 526: 'A05',
  537: 'A05', 541: 'A05', 547: 'A05', 611: 'A05', 614: 'A05', 756: 'A05', 776: 'A05', 942: 'A05', 1004: 'A05',
  1032: 'A05', 1174: 'A05',
  // A06 Vulnerable and Outdated Components
  1104: 'A06',
  // A07 Identification and Authentication Failures
  255: 'A07', 259: 'A07', 287: 'A07', 288: 'A07', 290: 'A07', 294: 'A07', 295: 'A07', 297: 'A07', 300: 'A07',
  302: 'A07', 304: 'A07', 306: 'A07', 307: 'A07', 346: 'A07', 384: 'A07', 521: 'A07', 613: 'A07', 620: 'A07',
  640: 'A07', 798: 'A07', 940: 'A07', 1216: 'A07',
  // A08 Software and Data Integrity Failures
  345: 'A08', 353: 'A08', 426: 'A08', 494: 'A08', 502: 'A08', 565: 'A08', 784: 'A08', 829: 'A08', 830: 'A08',
  915: 'A08',
  // A09 Security Logging and Monitoring Failures
  117: 'A09', 223: 'A09', 532: 'A09', 778: 'A09',
  // A10 Server-Side Request Forgery
  918: 'A10',
};

/** Parse 'CWE-79', 'cwe-79', '79' -> 79; anything else -> null. */
export function parseCweNumber(cwe: string): number | null {
  const m = /^\s*(?:CWE[-_ ]?)?(\d{1,5})\s*$/i.exec(cwe);
  return m ? Number(m[1]) : null;
}

/** OWASP Top 10 2021 labels for the given CWE ids; de-duplicated, sorted by category id. */
export function standardsForCwe(cwe: string[]): { owaspTop10: string[] } {
  const ids = new Set<string>();
  for (const c of cwe) {
    const n = parseCweNumber(c);
    if (n === null) continue;
    const cat = CWE_TO_OWASP[n];
    if (cat) ids.add(cat);
  }
  return { owaspTop10: [...ids].sort().map((k) => OWASP_LABELS[k]!) };
}
