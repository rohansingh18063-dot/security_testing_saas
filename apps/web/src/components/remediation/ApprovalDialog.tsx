"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH, approvalRequirements, approvalState } from "../../lib/remediation/guards";
import type { ApprovePatchRequest, PatchDto } from "../../lib/remediation/types";

/** Exactly what approving will (and will not) do. Text only. Everything shown comes from the PatchDto. */
export function ApprovalConsequences({ patch }: { patch: PatchDto }) {
  return (
    <div className="space-y-2 rounded-lg border border-fixes-emerald-200 bg-fixes-emerald-50 p-3 text-sm text-fixes-emerald-900" data-testid="approval-consequences">
      <p className="font-semibold">What happens if you approve</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Approving only records your decision, your name and your reason. It does not change your code or GitHub by itself.</li>
        {patch.delivery === "pull_request" ? (
          <li>
            Afterwards, an owner or you can open a pull request. The app then creates a NEW branch named <code>audit/fix-</code> followed by 12 characters and
            opens a pull request from it. It never changes your default branch and never merges.
          </li>
        ) : (
          <li>Afterwards you download the approved patch bundle and apply it yourself, then mark it applied here. Nothing is pushed anywhere.</li>
        )}
        <li>The approval is tied to the exact diff you see now (fingerprint {patch.diffSha256.slice(0, 12)}). If the patch changes, the approval is refused.</li>
      </ul>
      <p className="font-semibold">Files this patch changes ({patch.filesTouched.length})</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {patch.filesTouched.map((f) => (
          <li key={f} className="break-all font-mono text-xs">
            {f}
          </li>
        ))}
      </ul>
      <p className="text-xs">
        +{patch.additions} lines, -{patch.deletions} lines.
      </p>
      {patch.newDependencies.length > 0 ? (
        <p>
          It adds {patch.newDependencies.length} new {patch.newDependencies.length === 1 ? "dependency" : "dependencies"}:{" "}
          {patch.newDependencies.map((d) => `${d.name}@${d.version} (${d.ecosystem})`).join(", ")}.
        </p>
      ) : null}
      <p>{patch.origin === "ai" ? "The fix is written by AI and is not yet verified." : "The fix comes from a ready-made template and is not yet verified."}</p>
    </div>
  );
}

export interface ApprovalFormProps {
  patch: PatchDto;
  reason: string;
  reviewed: boolean;
  dependencyAck: boolean;
  extraPathAck: boolean;
  pending: boolean;
  error?: string | null;
  onReason: (v: string) => void;
  onReviewed: (v: boolean) => void;
  onDependencyAck: (v: boolean) => void;
  onExtraPathAck: (v: boolean) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Controlled, stateless form body (easy to render in tests). Approve is disabled until every item is satisfied. */
export function ApprovalForm(props: ApprovalFormProps) {
  const { patch } = props;
  const req = approvalRequirements(patch);
  const state = approvalState({
    reason: props.reason,
    reviewed: props.reviewed,
    dependencyAckRequired: req.dependencyAckRequired,
    dependencyAck: props.dependencyAck,
    extraPathAckRequired: req.extraPathAckRequired,
    extraPathAck: props.extraPathAck,
    pending: props.pending,
    validationFailed: req.validationFailed,
    diffMissing: req.diffMissing,
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (state.canSubmit) props.onSubmit();
      }}
      className="space-y-4"
    >
      <ApprovalConsequences patch={patch} />
      <div className="space-y-1">
        <label htmlFor="approve-reason" className="text-sm font-medium">
          Why are you approving this patch?
        </label>
        <textarea
          id="approve-reason"
          value={props.reason}
          maxLength={MAX_REASON_LENGTH}
          rows={3}
          onChange={(e) => props.onReason(e.target.value)}
          aria-describedby="approve-reason-hint"
          className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
        />
        <p id="approve-reason-hint" className="text-xs text-slate-600">
          At least {MIN_REASON_LENGTH} characters. Stored in the history. Do not paste secrets.
        </p>
      </div>
      <label className="flex min-h-[44px] items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={props.reviewed} onChange={(e) => props.onReviewed(e.target.checked)} />
        <span>I read the diff and the checks, and I understand the fix is not yet verified.</span>
      </label>
      {req.dependencyAckRequired ? (
        <label className="flex min-h-[44px] items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={props.dependencyAck} onChange={(e) => props.onDependencyAck(e.target.checked)} />
          <span>This patch adds new dependencies. I checked them myself and I accept them.</span>
        </label>
      ) : null}
      {req.extraPathAckRequired ? (
        <label className="flex min-h-[44px] items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={props.extraPathAck} onChange={(e) => props.onExtraPathAck(e.target.checked)} />
          <span>This patch changes sensitive files (build, CI or key files). I confirm that is intended.</span>
        </label>
      ) : null}
      {props.error ? (
        <p role="alert" className="text-sm text-security-rose-900">
          {props.error}
        </p>
      ) : null}
      {!state.canSubmit && state.missing.length > 0 ? (
        <ul className="list-disc pl-5 text-xs text-slate-600" data-testid="approval-missing">
          {state.missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={props.onCancel}
          className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          data-testid="approve-submit"
          disabled={!state.canSubmit}
          aria-disabled={!state.canSubmit}
          className="min-h-[44px] rounded-lg bg-fixes-emerald-700 px-4 text-sm font-medium text-white hover:bg-fixes-emerald-900 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {props.pending ? "Approving…" : "Approve patch"}
        </button>
      </div>
    </form>
  );
}

/** Modal wrapper: focus moves in, Escape closes, no click-outside close (avoids accidents). */
export function ApprovalDialog({
  patch,
  pending,
  error,
  onApprove,
  onClose,
}: {
  patch: PatchDto;
  pending: boolean;
  error?: string | null;
  onApprove: (req: ApprovePatchRequest) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [dependencyAck, setDependencyAck] = useState(false);
  const [extraPathAck, setExtraPathAck] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, pending]);

  const req = approvalRequirements(patch);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/30 p-4">
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="approve-title"
        className="my-8 w-full max-w-2xl space-y-4 rounded-2xl border border-fixes-emerald-200 bg-white p-5 shadow-lg focus:outline-none"
      >
        <h2 id="approve-title" className="font-heading text-lg font-semibold">
          Approve this patch
        </h2>
        <ApprovalForm
          patch={patch}
          reason={reason}
          reviewed={reviewed}
          dependencyAck={dependencyAck}
          extraPathAck={extraPathAck}
          pending={pending}
          error={error}
          onReason={setReason}
          onReviewed={setReviewed}
          onDependencyAck={setDependencyAck}
          onExtraPathAck={setExtraPathAck}
          onCancel={onClose}
          // Body matches ApprovePatchRequestSchema (strict): reason, diffSha256 of the diff shown, both acks.
          onSubmit={() =>
            onApprove({
              reason: reason.trim(),
              diffSha256: patch.diffSha256,
              dependencyAck: req.dependencyAckRequired && dependencyAck,
              extraPathAck: req.extraPathAckRequired && extraPathAck,
            })
          }
        />
      </div>
    </div>
  );
}
