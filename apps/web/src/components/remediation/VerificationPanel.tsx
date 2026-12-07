import { OutcomeBadge, type Outcome } from "../OutcomeBadge";
import { formatDateTime } from "../projects/format";
import { CHECK_LABEL, checkOutcome, verificationDisplay, verificationHeadline } from "../../lib/remediation/guards";
import type { PatchDto, TestStatus, ValidationReport } from "../../lib/remediation/types";

/** Pre-apply checks: the deterministic validation of the diff that ran before anyone saw an Approve button. */
export function ValidationChecks({ validation, status }: { validation: ValidationReport | null; status: PatchDto["validationStatus"] }) {
  if (!validation) {
    return (
      <p className="text-sm text-slate-700">
        {status === "pending" ? "The automatic checks have not finished." : "No automatic checks were recorded."} That is not the same as passed.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {validation.checks.map((c) => (
        <li key={c.check} className="flex flex-wrap items-center gap-2 text-sm">
          <OutcomeBadge outcome={checkOutcome(c)} />
          <span className="font-medium">{CHECK_LABEL[c.check] ?? c.check}</span>
          {/* Server text: plain-language reason, rendered as text only. */}
          <span className="text-slate-600">{c.message}</span>
        </li>
      ))}
    </ul>
  );
}

const TEST_LABEL: Record<TestStatus, string> = {
  passed: "Tests passed",
  failed: "Tests failed",
  not_run: "No test evidence. Tests were not run.",
  unavailable: "No test evidence. Tests were not available for this project.",
};
const testOutcome = (t: TestStatus): Outcome => (t === "passed" ? "passed" : t === "failed" ? "failed" : "not_assessed");

const known = (v: boolean | null, yes: string, no: string, unknown: string) => (v === null ? unknown : v ? yes : no);

/**
 * Verification evidence. The headline says "Verified" only when verificationDisplay agrees (evidence required).
 * Anything else says what is missing. "fix applied" is never presented as verified.
 */
export function VerificationPanel({ patch }: { patch: PatchDto }) {
  const v = patch.verification;
  const d = verificationDisplay(patch);
  if (!v) {
    return (
      <div className="space-y-1 rounded-xl border border-dashed border-slate-300 p-4" data-testid="verification-panel">
        <p className="font-semibold">{d.kind === "failed" || d.kind === "rolled_back" ? verificationHeadline(d) : "No verification yet"}</p>
        <p className="text-sm text-slate-700">
          {patch.origin === "ai" ? "This fix is AI-generated and has not been checked. " : "This fix has not been checked. "}
          Verification re-scans the changed code and runs the project&apos;s tests where that is allowed.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 p-4" data-testid="verification-panel">
      <p className="font-semibold">{verificationHeadline(d)}</p>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-slate-600">Original problem</dt>
          <dd className="text-sm font-medium">{known(v.findingPresent, "Still detected", "No longer detected", "Could not be confirmed")}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">Tests</dt>
          <dd className="space-y-1 text-sm">
            <OutcomeBadge outcome={testOutcome(v.testsStatus)} />
            <p>{TEST_LABEL[v.testsStatus]}</p>
            {v.testsTotal !== null ? (
              <p className="text-xs text-slate-600">
                {v.testsTotal} total, {v.testsFailed ?? 0} failed
              </p>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-600">New problems introduced</dt>
          <dd className="text-sm font-medium">{v.newFindingsCount === null ? "Not determined" : String(v.newFindingsCount)}</dd>
        </div>
      </dl>
      <p className="text-xs text-slate-600">{v.modeBUsed ? "Tests ran in the isolated sandbox (Mode B)." : "Tests did not run in the sandbox."}</p>
      <div>
        <p className="text-sm font-semibold">Evidence ({v.evidence.length})</p>
        {v.evidence.length === 0 ? (
          <p className="text-sm text-slate-700">No evidence is attached, so this result cannot be called verified.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {v.evidence.map((e, i) => (
              <li key={`${e.kind}-${i}`}>
                <span className="font-medium">{e.kind}</span>
                {e.ref ? <code className="ml-1 break-all text-xs text-slate-600">{e.ref}</code> : <span className="ml-1 text-xs text-slate-600">(no run reference)</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-xs text-slate-600">Checked {formatDateTime(v.createdAt)}.</p>
    </div>
  );
}
