"use client";

import { useState } from "react";
import { formatDateTime } from "@/components/projects/format";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { capsRows } from "@/lib/live/format";
import { canVerify, TARGET_STATUS_LABEL, verifyFailureCopy } from "@/lib/live/gates";
import { useLiveChallenge, useRevokeLiveTarget, useVerifyLiveTarget } from "@/lib/live/api";
import type { LiveTargetDto, OwnershipMethod } from "@/lib/live/types";
import { CapsEditor } from "./CapsEditor";
import { OwnershipInstructions } from "./OwnershipInstructions";

const btn =
  "min-h-[44px] rounded-lg border border-performance-amber-700 px-4 text-sm font-medium hover:bg-performance-amber-50 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 disabled:opacity-50";

/** Status chip: text first, colour second. 'Verified' only for a target the API reports as verified. */
function StatusChip({ status }: { status: LiveTargetDto["status"] }) {
  const tone =
    status === "verified"
      ? "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900"
      : status === "pending_verification"
        ? "border-dashed border-slate-400 bg-white text-slate-800"
        : "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900";
  return (
    <span data-testid="target-status" data-status={status} className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${tone}`}>
      {TARGET_STATUS_LABEL[status]}
    </span>
  );
}

export function TargetCard({ target, featureEnabled }: { target: LiveTargetDto; featureEnabled: boolean }) {
  const [open, setOpen] = useState(target.status === "pending_verification");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const challenge = useLiveChallenge(target.id, open && target.status !== "revoked" && target.status !== "blocked");
  const verify = useVerifyLiveTarget();
  const revoke = useRevokeLiveTarget();

  const origin = `${target.scheme}://${target.host}${target.port === 443 || target.port === 80 ? "" : `:${target.port}`}`;
  const failure = verify.data && !verify.data.verified ? verifyFailureCopy(verify.data.failureCode) : null;
  const inactive = target.status === "revoked" || target.status === "blocked";

  const runVerify = (method: OwnershipMethod) => verify.mutate({ id: target.id, body: { method } });

  return (
    <article className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4" data-testid="target-card">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="break-all font-semibold">{origin}</h3>
        <StatusChip status={target.status} />
      </div>
      <p className="text-xs text-slate-600">
        {target.verifiedAt ? `Verified ${formatDateTime(target.verifiedAt)} by ${target.verifiedMethod === "dns_txt" ? "DNS record" : "file"}. ` : "Not verified. "}
        {target.verificationExpiresAt ? `Verification ends ${formatDateTime(target.verificationExpiresAt)}. ` : ""}
        {target.lastAttemptAt ? `Last check ${formatDateTime(target.lastAttemptAt)}.` : "No check made yet."}
      </p>
      {target.status === "blocked" ? (
        <p className="text-sm">This address is blocked and can never be scanned{target.blockedReason ? ` (${target.blockedReason})` : ""}.</p>
      ) : null}
      {target.status === "expired" ? <p className="text-sm">Verification has expired. Check it again before any scan can run.</p> : null}

      <div>
        <h4 className="text-sm font-semibold">Limits for this site</h4>
        <ul className="mt-1 grid gap-x-6 text-sm sm:grid-cols-2" data-testid="target-caps">
          {capsRows(target.caps).map((c) => (
            <li key={c.label}>
              {c.label}: <span className="font-medium">{c.value}</span>
            </li>
          ))}
        </ul>
      </div>

      {!inactive ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Hide steps and limits" : "Show steps and limits"}
          </button>
          {canVerify(target) ? (
            <>
              <button type="button" className={btn} disabled={verify.isPending || !featureEnabled} onClick={() => runVerify("dns_txt")} data-testid="verify-dns">
                Check DNS record now
              </button>
              <button type="button" className={btn} disabled={verify.isPending || !featureEnabled} onClick={() => runVerify("well_known_file")} data-testid="verify-file">
                Check file now
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {!inactive && canVerify(target) ? (
        <p className="text-xs text-slate-600" data-testid="verify-note">
          {featureEnabled
            ? "Only an owner can check ownership, revoke a site or change its limits. Pick the check that matches what you published."
            : "Ownership checks are unavailable while live scanning is switched off on this platform. Limits and revoke still work for owners."}
        </p>
      ) : null}

      {verify.isPending ? <p role="status" className="text-sm">Checking…</p> : null}
      {verify.data?.verified ? <p role="status" className="text-sm">Ownership verified.</p> : null}
      {failure ? <p role="alert" className="text-sm text-performance-amber-900">{failure}</p> : null}
      {verify.error ? <ErrorNotice title="Could not check ownership" error={verify.error} /> : null}

      {open && !inactive ? (
        <div className="space-y-4 border-t border-slate-200 pt-3">
          {challenge.isPending ? (
            <div role="status" aria-label="Loading steps" className="h-16 animate-pulse rounded-xl bg-performance-amber-50" />
          ) : challenge.error ? (
            <ErrorNotice title="Could not load the steps" error={challenge.error} onRetry={() => void challenge.refetch()} />
          ) : challenge.data ? (
            <OwnershipInstructions challenge={challenge.data} />
          ) : null}
          <CapsEditor key={JSON.stringify(target.caps)} targetId={target.id} caps={target.caps} />
        </div>
      ) : null}

      {!inactive ? (
        <div className="border-t border-slate-200 pt-3">
          {confirmRevoke ? (
            <div className="space-y-2" data-testid="revoke-confirm">
              <p className="text-sm">Revoking removes this site from live scanning. Any running scan on it is stopped. You can add it again later.</p>
              {revoke.error ? <ErrorNotice title="Could not revoke" error={revoke.error} /> : null}
              <div className="flex gap-2">
                <button type="button" className={btn} disabled={revoke.isPending} onClick={() => revoke.mutate(target.id)}>
                  Yes, revoke this site
                </button>
                <button type="button" className={btn} onClick={() => setConfirmRevoke(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className={btn} onClick={() => setConfirmRevoke(true)}>
              Revoke site…
            </button>
          )}
        </div>
      ) : null}
    </article>
  );
}
