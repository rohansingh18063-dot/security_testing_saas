"use client";

import { useState } from "react";
import {
  downloadBundle,
  useApprovePatch,
  useCreatePullRequest,
  useMarkApplied,
  useRejectPatch,
  useRollbackPatch,
  useVerifyPatch,
} from "../../lib/remediation/api";
import {
  approveBlockers,
  bundleBlockers,
  canRollback,
  errorText,
  isCiAckNeeded,
  isReasonValid,
  markAppliedBlockers,
  MAX_REASON_LENGTH,
  MIN_REASON_LENGTH,
  pullRequestBlockers,
  rejectBlockers,
  rollbackBlockers,
  verifyBlockers,
} from "../../lib/remediation/guards";
import type { PatchDto, RemediationStatusDto, SandboxGateStatusDto, Viewer } from "../../lib/remediation/types";
import { ApprovalDialog } from "./ApprovalDialog";

const primary =
  "min-h-[44px] rounded-lg bg-fixes-emerald-700 px-4 text-sm font-medium text-white hover:bg-fixes-emerald-900 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const secondary =
  "min-h-[44px] rounded-lg border border-fixes-emerald-700 px-4 text-sm font-medium text-fixes-emerald-900 hover:bg-fixes-emerald-50 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 disabled:cursor-not-allowed disabled:opacity-50";

/** A disabled button always has the reasons listed under it (Doc 09: a disabled state explains what to change). */
export function WhyDisabled({ reasons }: { reasons: string[] }) {
  if (reasons.length === 0) return null;
  return (
    <ul className="list-disc pl-5 text-xs text-slate-600" data-testid="why-disabled">
      {reasons.map((r) => (
        <li key={r}>{r}</li>
      ))}
    </ul>
  );
}

/** Button that opens a small form asking for a typed reason (reject, roll back). */
function ReasonAction({
  label,
  explain,
  submitLabel,
  pendingLabel,
  blockers,
  pending,
  error,
  onSubmit,
}: {
  label: string;
  explain: string;
  submitLabel: string;
  pendingLabel: string;
  blockers: string[];
  pending: boolean;
  error: string | null;
  onSubmit: (reason: string, done: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const id = `reason-${label.replace(/\W+/g, "-").toLowerCase()}`;
  if (!open) {
    return (
      <div className="space-y-1">
        <button type="button" className={secondary} disabled={blockers.length > 0} onClick={() => setOpen(true)}>
          {label}…
        </button>
        <WhyDisabled reasons={blockers} />
      </div>
    );
  }
  return (
    <form
      className="space-y-2 rounded-xl border border-slate-200 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (isReasonValid(reason) && !pending) onSubmit(reason.trim(), () => setOpen(false));
      }}
    >
      <p className="text-sm">{explain}</p>
      <label htmlFor={id} className="text-sm font-medium">
        Why? (stored in the history)
      </label>
      <textarea
        id={id}
        value={reason}
        maxLength={MAX_REASON_LENGTH}
        rows={2}
        onChange={(e) => setReason(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
      />
      <p className="text-xs text-slate-600">At least {MIN_REASON_LENGTH} characters.</p>
      {error ? (
        <p role="alert" className="text-sm text-security-rose-900">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="button" className={secondary} onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button type="submit" className={primary} disabled={!isReasonValid(reason) || pending}>
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}

/**
 * Every action the API offers for a patch: approve, reject, download the bundle, "I applied it" (file delivery),
 * open a pull request (4c), verify, roll back. The buttons are advisory: the server re-checks the role, the state,
 * the gates and the diff fingerprint, and the database re-checks the important ones.
 */
export function PatchActions({
  patch,
  status,
  sandbox,
  viewer,
}: {
  patch: PatchDto;
  status: RemediationStatusDto | undefined;
  sandbox: SandboxGateStatusDto | undefined;
  viewer: Viewer | undefined;
}) {
  const approve = useApprovePatch(patch.id);
  const reject = useRejectPatch(patch.id);
  const markApplied = useMarkApplied(patch.id);
  const createPr = useCreatePullRequest(patch.id);
  const verify = useVerifyPatch(patch.id);
  const rollback = useRollbackPatch(patch.id);
  const [dialog, setDialog] = useState(false);
  const [ciConfirmed, setCiConfirmed] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlBusy, setDlBusy] = useState(false);

  const approveB = approveBlockers(patch, viewer);
  const markB = markAppliedBlockers(patch, viewer);
  const prB = pullRequestBlockers(patch, status, viewer, ciConfirmed);
  const verifyB = verifyBlockers(patch, viewer, sandbox);
  const bundleB = bundleBlockers(patch);
  const ciNeeded = isCiAckNeeded(patch);

  async function download() {
    setDlBusy(true);
    setDlError(null);
    try {
      await downloadBundle([patch.id]);
    } catch (e) {
      setDlError(errorText(e));
    } finally {
      setDlBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        {patch.state === "proposed" ? (
          <>
            <div className="space-y-1">
              <button type="button" className={primary} disabled={approveB.length > 0} onClick={() => setDialog(true)}>
                Approve…
              </button>
              <WhyDisabled reasons={approveB} />
            </div>
            <ReasonAction
              label="Reject"
              explain="Rejecting closes this patch. It cannot be approved afterwards. Nothing in your code or GitHub changes."
              submitLabel="Reject patch"
              pendingLabel="Rejecting…"
              blockers={rejectBlockers(patch, viewer)}
              pending={reject.isPending}
              error={reject.error ? errorText(reject.error) : null}
              onSubmit={(reason, done) => reject.mutate({ reason }, { onSuccess: done })}
            />
          </>
        ) : null}

        {patch.state === "approved" && patch.delivery === "zip_bundle" ? (
          <div className="space-y-1">
            <button type="button" className={primary} disabled={markB.length > 0 || markApplied.isPending} onClick={() => markApplied.mutate()}>
              {markApplied.isPending ? "Saving…" : "I applied this patch"}
            </button>
            <p className="text-xs text-slate-600">Press this only after you applied the downloaded patch to your own code. It records your statement; it does not check it.</p>
            <WhyDisabled reasons={markB} />
            {markApplied.error ? (
              <p role="alert" className="text-sm text-security-rose-900">
                {errorText(markApplied.error)}
              </p>
            ) : null}
          </div>
        ) : null}

        {patch.state === "approved" && patch.delivery === "pull_request" ? (
          <div className="space-y-1">
            {ciNeeded ? (
              <label className="flex min-h-[44px] items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={ciConfirmed} onChange={(e) => setCiConfirmed(e.target.checked)} />
                <span>This patch changes build, CI or key files. I reviewed those changes and want a pull request.</span>
              </label>
            ) : null}
            <button
              type="button"
              className={primary}
              disabled={prB.length > 0 || createPr.isPending}
              onClick={() => createPr.mutate(ciNeeded ? { confirmCiPaths: true } : {})}
            >
              {createPr.isPending ? "Creating branch…" : "Open pull request"}
            </button>
            <p className="text-xs text-slate-600">Creates a new branch and a pull request. Your default branch is never changed and nothing is merged.</p>
            <WhyDisabled reasons={prB} />
            {createPr.error ? (
              <p role="alert" className="text-sm text-security-rose-900">
                {errorText(createPr.error)}
              </p>
            ) : null}
          </div>
        ) : null}

        {patch.state === "applied" ? (
          <div className="space-y-1">
            <button type="button" className={secondary} disabled={verifyB.length > 0 || verify.isPending} onClick={() => verify.mutate()}>
              {verify.isPending ? "Starting…" : "Verify (re-scan and run tests)"}
            </button>
            <WhyDisabled reasons={verifyB} />
            {verify.data ? (
              <p role="status" className="text-sm text-slate-700">
                Verification queued. {verify.data.testsWillRun ? "The project's tests will run in the sandbox." : "Tests will not run: only a re-scan, which can never count as verified."} This page
                updates when the result arrives.
              </p>
            ) : null}
            {verify.error ? (
              <p role="alert" className="text-sm text-security-rose-900">
                {errorText(verify.error)}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {patch.delivery === "zip_bundle" ? (
        <section aria-label="Download" className="space-y-2">
          <button type="button" className={secondary} disabled={bundleB.length > 0 || dlBusy} onClick={() => void download()}>
            {dlBusy ? "Preparing…" : "Download approved patch bundle (ZIP)"}
          </button>
          <WhyDisabled reasons={bundleB} />
          {dlError ? (
            <p role="alert" className="text-sm text-security-rose-900">
              {dlError}
            </p>
          ) : null}
        </section>
      ) : null}

      {canRollback(patch) ? (
        <section aria-label="Roll back" className="space-y-1">
          <ReasonAction
            label="Roll back"
            explain="Rolling back records that this patch was undone. It does not change your code or delete your branch: revert the change yourself, and for a pull request check on GitHub that it is closed."
            submitLabel="Roll back"
            pendingLabel="Rolling back…"
            blockers={rollbackBlockers(patch, viewer)}
            pending={rollback.isPending}
            error={rollback.error ? errorText(rollback.error) : null}
            onSubmit={(reason, done) => rollback.mutate({ reason }, { onSuccess: done })}
          />
        </section>
      ) : null}

      {dialog ? (
        <ApprovalDialog
          patch={patch}
          pending={approve.isPending}
          error={approve.error ? errorText(approve.error) : null}
          onClose={() => setDialog(false)}
          onApprove={(req) => approve.mutate(req, { onSuccess: () => setDialog(false) })}
        />
      ) : null}
    </div>
  );
}
