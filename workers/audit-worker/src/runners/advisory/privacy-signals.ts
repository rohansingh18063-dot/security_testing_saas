import type { AdvisorySignal } from '@audit/shared';
import { dedupe } from './backup-signals.js';
import { evidenceForLine, signal, type FileView } from './signal-types.js';

/**
 * Module 18: data-flow inventory from static code signals. Output is "evidence for review", not a compliance claim
 * (wording marked for legal review in packages/shared/src/advisory.ts LEGAL_REVIEW_WORDING).
 * Everything is a heuristic: field-name matches can be false positives, and flows built dynamically are invisible.
 * No snippet is stored, only file, line and the sha256 of the line.
 */

// Canonical label per matched field name. The label (not the raw match) is what is stored as `detail`.
const PII_FIELDS: ReadonlyArray<[RegExp, string]> = [
  [/\be[_-]?mail(?:_?address)?\b/i, 'email'],
  [/\bphone(?:_?number)?\b|\bmobile(?:_?number)?\b/i, 'phone'],
  [/\b(?:ssn|social_?security(?:_?number)?)\b/i, 'government id'],
  [/\b(?:national_?id|passport(?:_?number)?)\b/i, 'government id'],
  [/\b(?:date_?of_?birth|birth_?date|dob)\b/i, 'date of birth'],
  [/\b(?:first_?name|last_?name|full_?name|given_?name|family_?name)\b/i, 'name'],
  [/\b(?:street_?address|address_?line\d?|postal_?code|zip_?code)\b/i, 'postal address'],
  [/\bip_?address\b/i, 'ip address'],
  [/\b(?:latitude|longitude|geo_?location)\b/i, 'location'],
  [/\b(?:credit_?card|card_?number|cvv|iban)\b/i, 'payment data'],
];

// Only files that define data shapes: avoids matching every UI string that says "email".
const SCHEMA_PATH_RE = /(schema|model|entity|entities|migration|migrations|\.prisma$|\.sql$|\.graphql$|dto)/i;

// npm package name -> vendor label. TODO(verify on first run): names are believed correct, not checked against the registry.
const ANALYTICS_PACKAGES: Readonly<Record<string, string>> = {
  '@segment/analytics-next': 'segment',
  'analytics-node': 'segment',
  mixpanel: 'mixpanel',
  'mixpanel-browser': 'mixpanel',
  '@amplitude/analytics-browser': 'amplitude',
  'posthog-js': 'posthog',
  'posthog-node': 'posthog',
  'react-ga': 'google analytics',
  'react-ga4': 'google analytics',
  '@sentry/browser': 'sentry',
  '@sentry/node': 'sentry',
  '@sentry/nextjs': 'sentry',
  '@hotjar/browser': 'hotjar',
  logrocket: 'logrocket',
  '@datadog/browser-rum': 'datadog rum',
  '@fullstory/browser': 'fullstory',
};

const THIRD_PARTY_HOSTS: ReadonlyArray<[RegExp, string]> = [
  [/googletagmanager\.com/i, 'google tag manager'],
  [/google-analytics\.com/i, 'google analytics'],
  [/connect\.facebook\.net/i, 'meta pixel'],
  [/static\.hotjar\.com/i, 'hotjar'],
  [/cdn\.segment\.com/i, 'segment'],
];

const LOG_PII_RE = /\b(?:console\.(?:log|info|debug|warn)|logger\.\w+|log\.\w+)\s*\(.*\b(email|phone|ssn|password|address|token)\b/i;
const DATA_RIGHTS_RE = /(?:['"`]\/?(?:api\/)?(?:v\d+\/)?(?:users?|accounts?|me|privacy)\/(?:me\/)?(?:export|download-data|delete|erase)\b|\b(?:delete[_-]?account|export[_-]?(?:my[_-]?)?data|data[_-]?export|right[_-]?to[_-]?erasure)\b)/i;
const CONSENT_RE = /\b(?:cookie[-_ ]?consent|cookie[-_ ]?banner|react-cookie-consent|consent[_-]?manager|onetrust|cookiebot|termly)\b/i;

export function privacySignals(files: readonly FileView[]): AdvisorySignal[] {
  const out: AdvisorySignal[] = [];
  for (const f of files) {
    const isSchema = SCHEMA_PATH_RE.test(f.path);
    const isPackageJson = /(^|\/)package\.json$/.test(f.path);

    if (isPackageJson) {
      f.lines.forEach((line, i) => {
        const m = /^\s*"([^"]+)"\s*:\s*"/.exec(line);
        const vendor = m && m[1] ? ANALYTICS_PACKAGES[m[1]] : undefined;
        if (vendor) out.push(signal('analytics_sdk', 'third_party_sharing', evidenceForLine(f.path, i + 1, line), vendor));
      });
    }

    f.lines.forEach((line, i) => {
      if (line.length > 2000) return;
      const lineNo = i + 1;
      if (isSchema) {
        for (const [re, label] of PII_FIELDS) {
          if (re.test(line)) out.push(signal('personal_data_field', 'personal_data_field', evidenceForLine(f.path, lineNo, line), label));
        }
      }
      for (const [re, label] of THIRD_PARTY_HOSTS) {
        if (re.test(line)) out.push(signal('third_party_script', 'third_party_sharing', evidenceForLine(f.path, lineNo, line), label));
      }
      const log = LOG_PII_RE.exec(line);
      if (log) out.push(signal('personal_data_in_logs', 'pii_in_logs', evidenceForLine(f.path, lineNo, line), (log[1] ?? '').toLowerCase()));
      if (!isPackageJson && DATA_RIGHTS_RE.test(line)) out.push(signal('data_rights_endpoint', 'data_rights', evidenceForLine(f.path, lineNo, line)));
      if (CONSENT_RE.test(line)) out.push(signal('consent_mechanism', 'consent', evidenceForLine(f.path, lineNo, line)));
    });
  }
  return dedupe(out);
}
