// Honest gate explanations for live scanning. Pure, unit-tested. Order = the order the API checks them
// (LIVE_REFUSAL_REASONS), so the first banner is the first thing that blocks a scan.
// Unknown settings (not loaded / failed) never read as "on": every control stays disabled.

import { knownStopReasonCopy } from "./format";
import type { LiveRefusalReason, LiveSettingsDto, LiveTargetDto } from "./types";

export interface GateNotice {
  id: "unknown" | "feature_off" | "global_kill" | "org_kill" | "not_opted_in" | "g5_not_acknowledged" | "no_verified_target";
  title: string;
  body: string;
}

export function gateNotices(settings: LiveSettingsDto | undefined, targets?: readonly LiveTargetDto[]): GateNotice[] {
  if (!settings) {
    return [
      {
        id: "unknown",
        title: "Live scan settings could not be loaded",
        body: "Until they load, live scanning is treated as switched off. Nothing here will start a scan.",
      },
    ];
  }
  const out: GateNotice[] = [];
  if (!settings.featureEnabled) {
    out.push({
      id: "feature_off",
      title: "Live scanning is switched off on this platform",
      body: "It is off by default. No site is scanned and no traffic is sent while it is off. Adding a site, checking ownership and turning live scanning on for your organisation are unavailable until the platform owner turns it on after the safety review. You can still see your sites, change their limits, revoke them and use the emergency stop.",
    });
  }
  if (settings.globalKillActive) {
    out.push({
      id: "global_kill",
      title: "Platform-wide stop is on",
      body: "All live scans for every customer are stopped. Running scans were told to stop. Your organisation cannot override this.",
    });
  }
  if (settings.orgKillActive) {
    out.push({
      id: "org_kill",
      title: "Your organisation's stop is on",
      body: "Live scans for your organisation are stopped. You can resume them from the stop panel below.",
    });
  }
  if (!settings.optedIn) {
    out.push({
      id: "not_opted_in",
      title: "Your organisation has not turned on live scanning",
      body: "An owner must switch it on below. It is off until then.",
    });
  }
  if (!settings.gateAcknowledged) {
    out.push({
      id: "g5_not_acknowledged",
      title: "The live scanning agreement has not been accepted",
      body: "An owner must read and accept the agreement below. If the wording changes, the agreement has to be accepted again.",
    });
  }
  // Only meaningful once the org-level gates are open, otherwise it is noise.
  if (targets && targets.length > 0 && !targets.some((t) => t.status === "verified")) {
    out.push({
      id: "no_verified_target",
      title: "No site has been verified yet",
      body: "A scan only runs against a site you have proved you control. Follow the steps on a site below, then press Check now.",
    });
  }
  return out;
}

/** True only when every organisation-level gate is open. Targets still need to be verified one by one. */
export function liveScanningOpen(settings: LiveSettingsDto | undefined): boolean {
  return Boolean(
    settings && settings.featureEnabled && !settings.globalKillActive && !settings.orgKillActive && settings.optedIn && settings.gateAcknowledged,
  );
}

const REFUSAL_COPY: Record<LiveRefusalReason, string> = {
  feature_disabled: "Live scanning is switched off on this platform.",
  global_kill_switch: "The platform-wide stop is on.",
  org_kill_switch: "Your organisation's stop is on.",
  org_not_opted_in: "Your organisation has not turned on live scanning.",
  g5_not_acknowledged: "The live scanning agreement has not been accepted.",
  target_not_found: "That site was not found.",
  target_not_verified: "Ownership of that site is not verified.",
  verification_expired: "Ownership verification has expired. Check it again.",
  target_address_forbidden: "That address points to a private or internal network, so it is never scanned.",
  target_name_forbidden: "That name is an internal name, so it is never scanned.",
  dns_unresolvable: "The site name could not be resolved.",
  caps_exceeded: "The requested load is above the allowed limits.",
  concurrency_limit: "Too many scans are already running.",
  cooldown_active: "This site was scanned very recently. Wait a few minutes.",
  frequency_limit: "The daily limit of scans was reached.",
  run_kind_not_allowed: "That kind of scan is not allowed for this site.",
};

/** Unknown codes (a newer API) get a generic line and never expose the raw code as a claim. */
export function refusalCopy(code: string | null | undefined): string {
  if (!code) return "";
  return (REFUSAL_COPY as Record<string, string>)[code] ?? "The action was refused.";
}

const VERIFY_FAILURE_COPY: Record<string, string> = {
  record_not_found: "We did not find the record yet. DNS changes can take a while; try again later.",
  value_mismatch: "We found a record, but its value is not the one shown here.",
  file_not_found: "We did not find the file at that address.",
  file_mismatch: "The file was found, but its contents are not exactly the code shown here.",
  rate_limited: "Too many checks for this site. Try again later.",
  target_address_forbidden: "That address points to a private or internal network, so it cannot be verified.",
  target_name_forbidden: "That name is an internal name, so it cannot be verified.",
  dns_unresolvable: "The site name could not be resolved.",
  // Outcome codes actually returned by 5a OwnershipService (VerifyOutcome).
  not_found: "We did not find the record or file yet. DNS changes can take a while; try again later.",
  token_mismatch: "We found something, but it is not the code shown here.",
  blocked_address: "That address points to a private or internal network, so it cannot be verified.",
  redirect_refused: "The check was redirected, which is not allowed. Serve the file directly at that address.",
  timeout: "The check timed out. Try again later.",
  error: "The check could not be completed. Try again later.",
};

export function verifyFailureCopy(code: string | null | undefined): string {
  if (!code) return "Verification did not succeed.";
  return VERIFY_FAILURE_COPY[code] ?? "Verification did not succeed.";
}

export const TARGET_STATUS_LABEL: Record<LiveTargetDto["status"], string> = {
  pending_verification: "Waiting for verification",
  verified: "Verified",
  expired: "Verification expired",
  revoked: "Revoked",
  blocked: "Blocked",
};

/** A target can start a scan only if verified. The API re-checks; this only drives button state. */
export function targetCanBeScanned(t: Pick<LiveTargetDto, "status">): boolean {
  return t.status === "verified";
}

export function canVerify(t: Pick<LiveTargetDto, "status">): boolean {
  return t.status === "pending_verification" || t.status === "expired" || t.status === "verified";
}

// Action codes written by the staged 5a services (live_audit.action): live-targets.service, ownership.service,
// kill-switch.service and live-guard.service. Unknown codes print a generic label.
const ACTION_LABEL: Record<string, string> = {
  target_created: "Site added",
  verification_attempt: "Ownership check did not succeed",
  verification_succeeded: "Ownership verified",
  target_revoked: "Site revoked",
  caps_changed: "Limits changed",
  opt_in_enabled: "Live scanning turned on for the organisation",
  opt_in_disabled: "Live scanning turned off for the organisation",
  g5_acknowledged: "Agreement accepted",
  kill_switch_on: "Emergency stop switched on",
  kill_switch_off: "Emergency stop switched off",
  run_authorized: "Scan authorised",
  run_refused: "Scan refused",
  run_heartbeat_stop: "Running scan told to stop",
  run_finished: "Scan finished",
};

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? "Live action";
}

/**
 * Plain sentence for an audit-trail reason code. The code can be a refusal reason (LiveRefusalReason), a stop reason
 * (LiveStopReason) or a verification outcome. Unknown codes never print as a claim.
 */
export function reasonCopy(code: string | null | undefined): string {
  if (!code) return "";
  const refusal = (REFUSAL_COPY as Record<string, string | undefined>)[code];
  if (refusal) return refusal;
  const stop = knownStopReasonCopy(code);
  if (stop) return stop;
  const verify = VERIFY_FAILURE_COPY[code];
  if (verify) return verify;
  return "A reason was recorded for this action.";
}

/**
 * Reason code of a live result (5b reasonCode). Runners write 'live_refused_<refusal reason>' when the guard said no, plus a
 * few fixed codes of their own. Unknown codes print a generic sentence.
 */
const RESULT_REASON_COPY: Record<string, string> = {
  feature_disabled: "Live scanning is switched off on this platform.",
  image_missing: "The scanning tool was not available on the scanner host.",
  no_live_target: "No live site was chosen for this audit.",
  live_token_missing: "The scanner was not set up to talk to the platform.",
  live_network_missing: "The scanner network for live runs was not set up.",
  lease_ended: "The run was stopped before its results arrived.",
  guard_refused_at_ingest: "A safety check refused the results when they arrived, so they were not kept.",
};

export function resultReasonCopy(code: string | null | undefined): string {
  if (!code) return "";
  if (code.startsWith("live_refused_")) return refusalCopy(code.slice("live_refused_".length));
  const own = RESULT_REASON_COPY[code];
  if (own) return own;
  const stop = knownStopReasonCopy(code);
  if (stop) return stop;
  return "A reason was recorded for this result.";
}
