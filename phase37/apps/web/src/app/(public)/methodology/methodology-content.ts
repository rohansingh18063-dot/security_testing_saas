/**
 * Static copy for the public methodology page. No tenant data, no network. Numbers (weights, caps, module list)
 * are NOT written here: the page reads them from @audit/shared so the page cannot drift from the code.
 *
 * Wording rules: never "secure", never "compliant", never "certified". Plain language.
 */

/** Bump on any change to this page's claims. Shown on the page next to the date. */
export const METHODOLOGY_VERSION = "2026-12-01.1";
export const METHODOLOGY_UPDATED = "1 December 2026";

export const OUTCOMES: { name: string; meaning: string }[] = [
  { name: "Passed", meaning: "The check ran on the code we could read and found nothing. This is about the assessed scope only." },
  { name: "Failed", meaning: "The check ran and found at least one issue. Each issue is a finding with the file and line." },
  { name: "Not assessed", meaning: "The check did not run, for a stated reason (for example, no lockfile, or the module is not available yet). It is never counted as passed." },
  { name: "Not applicable", meaning: "The check does not apply to your stack, so it is left out of coverage." },
  { name: "Error", meaning: "The check tried to run and broke. We show it as an error, not as a pass and not as a fail." },
];

export const LIMITATIONS: string[] = [
  "Automated scans cannot find every problem. A result of \"no issues found in assessed scope\" is not a statement that the code is secure.",
  "Some findings are false alarms and some real problems are missed. Each finding shows a confidence level so you can judge it.",
  "We read the code you upload or connect. Nothing is run unless a feature that runs code is switched on, and those features are off by default.",
  "We only check what we have rules for. Languages and frameworks we do not support show as not assessed or not applicable, with a reason.",
  "Dependency results depend on a vulnerability database. The page for each result shows how fresh that database was; an old or missing database is reported, not hidden.",
  "Some modules only collect evidence or raise questions for a person to answer (for example backup, privacy and business-logic modules). They cannot show a pass without evidence.",
  "A scan is not a penetration test, an audit by an independent firm, or a certification of any kind.",
  "AI-written text, where it is switched on, is labelled \"AI-generated\". It explains and suggests. It never changes a finding's severity or status and never changes a check outcome.",
];

export const CHANGELOG: { version: string; date: string; note: string }[] = [
  { version: "2026-12-01.1", date: "1 December 2026", note: "First public version of this page." },
];

/**
 * Where the accuracy report lives. Read from env at build/run time; only an https URL is ever linked.
 * When unset the page says the report is not published yet (an honest state, not a broken link).
 */
export function accuracyReportUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
