"use client";

import { useState } from "react";
import type { SandboxGateStatusDto } from "@audit/shared";
import { useSandboxAcknowledge, useSandboxOptIn, useSandboxOptOut } from "../../lib/remediation/api";
import { errorText } from "../../lib/remediation/guards";

/** Same stored notice label as the Fix settings page, so both pages record the same text version. */
export const MODE_B_NOTICE_VERSION = "mode-b-notice-2026-12-v1";

const btn =
  "min-h-[44px] rounded-lg border border-fixes-emerald-700 bg-fixes-emerald-100 px-4 text-sm font-medium text-fixes-emerald-900 hover:bg-fixes-emerald-50 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 disabled:cursor-not-allowed disabled:opacity-50";

/** Owner-only choices, using the existing endpoints (opt-in, opt-out, g4-acknowledge). Others see a read-only note. */
export function OwnerActions({ gate, isOwner }: { gate: SandboxGateStatusDto | undefined; isOwner: boolean }) {
  const optIn = useSandboxOptIn();
  const optOut = useSandboxOptOut();
  const ack = useSandboxAcknowledge();
  const [tickOpt, setTickOpt] = useState(false);
  const [tickAck, setTickAck] = useState(false);
  if (!gate) return <p className="text-sm text-slate-700">Choices are unavailable because the gate status could not be loaded.</p>;
  if (!isOwner) return <p className="text-sm text-slate-700">Only an organisation owner can change these choices. Turning them on does not open the gate by itself.</p>;
  const busy = optIn.isPending || optOut.isPending || ack.isPending;
  const body = { acknowledgeRisk: true as const, noticeVersion: MODE_B_NOTICE_VERSION };
  const err = optIn.error ?? optOut.error ?? ack.error;
  return (
    <div className="space-y-4" data-testid="owner-actions">
      <div className="space-y-2">
        {gate.orgOptedIn ? (
          <button type="button" className={btn} disabled={busy} onClick={() => optOut.mutate()}>
            Stop allowing my code to run
          </button>
        ) : (
          <>
            <label className="flex min-h-[44px] items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 h-5 w-5" checked={tickOpt} onChange={(e) => setTickOpt(e.target.checked)} />
              <span>I understand the sandbox runs my project&apos;s own build and tests and is not approved until gate G4 passes.</span>
            </label>
            <button type="button" className={btn} disabled={busy || !tickOpt} onClick={() => optIn.mutate(body)}>
              Allow running my code in the sandbox
            </button>
          </>
        )}
      </div>
      <div className="space-y-2">
        <label className="flex min-h-[44px] items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={tickAck} onChange={(e) => setTickAck(e.target.checked)} />
          <span>I read the current sandbox test report and accept its findings.</span>
        </label>
        <button type="button" className={btn} disabled={busy || !tickAck || !gate.g4ReportRecorded || gate.orgAcknowledgedCurrentG4} onClick={() => ack.mutate(body)}>
          {gate.orgAcknowledgedCurrentG4 ? "Current report acknowledged" : "Acknowledge the current report"}
        </button>
        {!gate.g4ReportRecorded ? <p className="text-xs text-slate-700">There is no report to acknowledge yet, so this stays disabled.</p> : null}
      </div>
      {err ? (
        <p role="alert" className="text-sm text-security-rose-900">
          {errorText(err)}
        </p>
      ) : null}
    </div>
  );
}
