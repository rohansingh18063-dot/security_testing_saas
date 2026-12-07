"use client";

import { useState } from "react";
import { WRITE_ACK_TEXT, WRITE_ACK_VERSION } from "@audit/shared";
import { useInstallations } from "../../lib/github-api";
import {
  useGithubWriteStatus,
  useSandboxAcknowledge,
  useSandboxOptIn,
  useSandboxOptOut,
  useWriteConfirm,
  useWriteOptIn,
  useWriteRevoke,
} from "../../lib/remediation/api";
import { isFeatureOffApiError } from "../../lib/feature-off";
import { WRITE_STATE_LABEL, errorText, isGithubUpgradeUrl } from "../../lib/remediation/guards";
import type { RemediationStatusDto, SandboxGateStatusDto, Viewer } from "../../lib/remediation/types";

/** Version label stored with a Mode B opt-in / acknowledgement (the API stores it as noticeVersion, max 40 chars). */
export const MODE_B_NOTICE_VERSION = "mode-b-notice-2026-12-v1";

const btn =
  "min-h-[44px] rounded-lg bg-fixes-emerald-700 px-4 text-sm font-medium text-white hover:bg-fixes-emerald-900 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const btn2 =
  "min-h-[44px] rounded-lg border border-fixes-emerald-700 px-4 text-sm font-medium text-fixes-emerald-900 hover:bg-fixes-emerald-50 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 disabled:cursor-not-allowed disabled:opacity-50";

const onOff = (v: boolean) => (v ? "on" : "off");

function Err({ e }: { e: unknown }) {
  return e ? (
    <p role="alert" className="text-sm text-security-rose-900">
      {errorText(e)}
    </p>
  ) : null;
}

function SandboxSection({ gate, isOwner }: { gate: SandboxGateStatusDto | undefined; isOwner: boolean }) {
  const optIn = useSandboxOptIn();
  const optOut = useSandboxOptOut();
  const ack = useSandboxAcknowledge();
  const [tickOpt, setTickOpt] = useState(false);
  const [tickAck, setTickAck] = useState(false);
  if (!gate) {
    return <p className="text-sm text-slate-700">The sandbox status could not be loaded, so verification stays off.</p>;
  }
  const busy = optIn.isPending || optOut.isPending || ack.isPending;
  const body = { acknowledgeRisk: true as const, noticeVersion: MODE_B_NOTICE_VERSION };
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">{gate.notice}</p>
      <ul className="space-y-1 text-sm" data-testid="sandbox-gate">
        <li>Server switch (FEATURE_MODE_B_ENABLED): <strong>{onOff(gate.flagEnabled)}</strong></li>
        <li>Independent sandbox test report (G4) recorded: <strong>{gate.g4ReportRecorded ? "yes" : "no"}</strong></li>
        <li>Your organisation has allowed it: <strong>{gate.orgOptedIn ? "yes" : "no"}</strong></li>
        <li>An owner acknowledged the current report: <strong>{gate.orgAcknowledgedCurrentG4 ? "yes" : "no"}</strong></li>
        <li>
          Result: <strong data-testid="sandbox-allowed">{gate.allowed ? "verification may run tests" : "verification cannot run tests"}</strong>
          {gate.allowed ? "" : `. ${gate.reason}`}
        </li>
      </ul>
      {!isOwner ? (
        <p className="text-xs text-slate-600">Only an organisation owner can change these choices.</p>
      ) : (
        <div className="space-y-3">
          <div className="space-y-2">
            {gate.orgOptedIn ? (
              <button type="button" className={btn2} disabled={busy} onClick={() => optOut.mutate()}>
                Stop allowing my code to run
              </button>
            ) : (
              <>
                <label className="flex min-h-[44px] items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1 h-5 w-5" checked={tickOpt} onChange={(e) => setTickOpt(e.target.checked)} />
                  <span>I understand that verification runs my project&apos;s own build and tests in a sandbox that is not approved until gate G4 passes.</span>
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
            <button type="button" className={btn2} disabled={busy || !tickAck || !gate.g4ReportRecorded || gate.orgAcknowledgedCurrentG4} onClick={() => ack.mutate(body)}>
              {gate.orgAcknowledgedCurrentG4 ? "Current report acknowledged" : "Acknowledge the current report"}
            </button>
            {!gate.g4ReportRecorded ? <p className="text-xs text-slate-600">There is no report to acknowledge yet.</p> : null}
          </div>
          <Err e={optIn.error ?? optOut.error ?? ack.error} />
        </div>
      )}
    </div>
  );
}

function InstallationCard({ id, login, isOwner }: { id: string; login: string; isOwner: boolean }) {
  const st = useGithubWriteStatus(id);
  const optIn = useWriteOptIn(id);
  const confirm = useWriteConfirm(id);
  const revoke = useWriteRevoke(id);
  const [tick, setTick] = useState(false);
  const s = st.data;
  const busy = optIn.isPending || confirm.isPending || revoke.isPending;
  return (
    <div className="space-y-2 rounded-xl border border-fixes-emerald-200 bg-fixes-emerald-50 p-4" data-testid="write-installation">
      <h3 className="break-all text-sm font-semibold text-fixes-emerald-900">GitHub account {login}</h3>
      {st.isPending ? (
        <p className="text-sm">Loading…</p>
      ) : !s ? (
        <p className="text-sm">{errorText(st.error, "The status could not be loaded.")}</p>
      ) : (
        <>
          <p className="text-sm" data-testid="write-state">
            {WRITE_STATE_LABEL[s.state]}
          </p>
          {s.githubPermissions ? (
            <p className="text-xs text-slate-700">
              GitHub reports: contents {s.githubPermissions.contents}, pull requests {s.githubPermissions.pullRequests}.
            </p>
          ) : null}
          {!s.featureEnabled ? <p className="text-xs text-slate-700">Switched off on this server (FEATURE_REMEDIATION_WRITE_ENABLED).</p> : null}
          {!isOwner ? (
            <p className="text-xs text-slate-600">Only an organisation owner can change this.</p>
          ) : s.featureEnabled ? (
            <div className="space-y-2">
              {s.state === "not_opted_in" || s.state === "revoked" ? (
                <>
                  <p className="text-sm">{WRITE_ACK_TEXT}</p>
                  <label className="flex min-h-[44px] items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1 h-5 w-5" checked={tick} onChange={(e) => setTick(e.target.checked)} />
                    <span>I agree to the text above.</span>
                  </label>
                  <button
                    type="button"
                    className={btn}
                    disabled={busy || !tick}
                    onClick={() => optIn.mutate({ installationId: id, acknowledged: true, ackVersion: WRITE_ACK_VERSION })}
                  >
                    Request write access
                  </button>
                </>
              ) : null}
              {s.state === "requested" ? (
                <>
                  {isGithubUpgradeUrl(s.upgradeUrl) ? (
                    <p className="text-sm">
                      <a href={s.upgradeUrl} target="_blank" rel="noopener noreferrer" className="text-fixes-emerald-700 underline">
                        Review the permission request on GitHub
                      </a>
                    </p>
                  ) : null}
                  <button type="button" className={btn} disabled={busy} onClick={() => confirm.mutate({ installationId: id })}>
                    I accepted it on GitHub: confirm
                  </button>
                </>
              ) : null}
              {s.state === "requested" || s.state === "active" || s.state === "permission_missing" ? (
                <button type="button" className={btn2} disabled={busy} onClick={() => revoke.mutate({ installationId: id })}>
                  Switch off
                </button>
              ) : null}
              <Err e={optIn.error ?? confirm.error ?? revoke.error} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Settings page body. Nothing here is a stored "remediation setting": the platform switches are read from
 * GET /remediation/status, Mode B from /sandbox/*, GitHub write access from /github/write/*.
 */
export function SettingsForm({
  status,
  sandbox,
  viewer,
}: {
  status: RemediationStatusDto | undefined;
  sandbox: SandboxGateStatusDto | undefined;
  viewer: Viewer | undefined;
}) {
  const installs = useInstallations();
  const isOwner = viewer?.role === "owner";
  return (
    <div className="space-y-6">
      <section aria-labelledby="server-flags" className="space-y-2 rounded-xl border border-slate-200 p-4">
        <h2 id="server-flags" className="font-heading text-lg font-semibold">
          Server switches (read-only)
        </h2>
        <p className="text-sm text-slate-700">These are set by whoever runs this service. They are all off by default and cannot be changed here.</p>
        {status ? (
          <ul className="space-y-1 text-sm" data-testid="server-flags">
            <li>AI-written fixes: <strong>{onOff(status.aiPatchesEnabled)}</strong> (ready-made templates work either way)</li>
            <li>Opening pull requests: <strong>{onOff(status.remediationWriteEnabled)}</strong></li>
            <li>Running customer code to verify (Mode B): <strong>{onOff(status.modeBEnabled)}</strong></li>
          </ul>
        ) : (
          <p className="text-sm">The server switches could not be loaded. Treat everything as off.</p>
        )}
      </section>

      <section aria-labelledby="mode-b" className="space-y-2 rounded-xl border border-fixes-emerald-200 p-4">
        <h2 id="mode-b" className="font-heading text-lg font-semibold">
          Verification sandbox (Mode B)
        </h2>
        <SandboxSection gate={sandbox} isOwner={isOwner} />
      </section>

      <section aria-labelledby="gh-write" className="space-y-3">
        <h2 id="gh-write" className="font-heading text-lg font-semibold">
          Pull requests on GitHub
        </h2>
        <p className="text-sm text-slate-700">
          Optional. After a person approves a patch, the app may create a new branch and open a pull request. It never changes your default branch and never merges.
        </p>
        {installs.isPending ? (
          <p className="text-sm">Loading…</p>
        ) : isFeatureOffApiError(installs.error) ? (
          <p className="text-sm text-slate-700">GitHub is not set up on this server, so pull requests are not available; use the patch bundle instead.</p>
        ) : !installs.data || installs.data.length === 0 ? (
          <p className="text-sm text-slate-700">No GitHub account is connected. Pull requests are not available; use the patch bundle instead.</p>
        ) : (
          installs.data.map((i) => <InstallationCard key={i.id} id={i.id} login={i.accountLogin} isOwner={isOwner} />)
        )}
      </section>
    </div>
  );
}
