import { REJECTION_INFO, type RejectionCode } from "@audit/shared";

/**
 * Plain-language explanation of why an archive was refused. `detail` and
 * `entry` come from the server and may echo attacker-controlled file names, so
 * they are rendered only as React text nodes (escaped), never as HTML.
 */
export function RejectionCard({
  code,
  detail,
  entry,
}: {
  code: RejectionCode;
  detail?: string;
  entry?: string;
}) {
  // The code comes over the wire; an unknown value must not crash the page.
  const info = REJECTION_INFO[code] ?? REJECTION_INFO.internal_error;
  return (
    <section
      role="alert"
      aria-labelledby="rejection-title"
      className="rounded-lg border-2 border-security-rose-200 bg-security-rose-50 p-4 text-security-rose-900"
      data-rejection-code={code}
    >
      <h3 id="rejection-title" className="flex items-center gap-2 font-heading text-base font-semibold">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
        <span>Archive not accepted: {info.title}</span>
      </h3>
      <p className="mt-2 text-sm">{info.message}</p>

      {(detail || entry) && (
        <p className="mt-2 break-all rounded border border-security-rose-200 bg-white px-2 py-1 font-mono text-xs text-slate-900">
          {entry ? <span>{entry}</span> : null}
          {entry && detail ? <span> : </span> : null}
          {detail ? <span>{detail}</span> : null}
        </p>
      )}

      <h4 className="mt-3 text-sm font-semibold">What to do</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        <li>{info.fix}</li>
        <li>Create a new ZIP and upload it again.</li>
      </ul>

      {/* No docs page exists yet, so this is plain text rather than a broken link. */}
      <p className="mt-3 text-sm text-slate-700">
        We check every upload before scanning it, so unsafe or unreadable files never reach the scanners.
      </p>
    </section>
  );
}
