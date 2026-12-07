// Confirmation rule for the organisation kill switch. Pure so it can be unit-tested.
// Stopping live scans is the safe direction, so it only needs an explicit typed word. Resuming sends traffic to
// real sites again, so it needs a different word and is blocked while the platform-wide switch is on.

export type KillAction = "stop" | "resume";

export const KILL_CONFIRM_WORD: Readonly<Record<KillAction, string>> = Object.freeze({ stop: "STOP", resume: "RESUME" });

export function typedConfirmationMatches(action: KillAction, typed: string): boolean {
  return typed.trim().toUpperCase() === KILL_CONFIRM_WORD[action];
}

export interface KillSubmitState {
  canSubmit: boolean;
  /** Plain-language reason the button is disabled, or null. */
  blockedBecause: string | null;
}

/**
 * The submit button is enabled only when the confirm word matches. `orgKillActive` decides which action is on offer;
 * resuming is refused while `globalKillActive` (the API refuses too: this is only a clear message).
 */
export function killSubmitState(input: {
  orgKillActive: boolean;
  globalKillActive: boolean;
  typed: string;
  pending: boolean;
}): KillSubmitState {
  const action: KillAction = input.orgKillActive ? "resume" : "stop";
  if (input.pending) return { canSubmit: false, blockedBecause: "Working on it." };
  if (action === "resume" && input.globalKillActive) {
    return { canSubmit: false, blockedBecause: "The platform-wide stop is on. Your organisation cannot resume until it is lifted." };
  }
  if (!typedConfirmationMatches(action, input.typed)) {
    return { canSubmit: false, blockedBecause: `Type ${KILL_CONFIRM_WORD[action]} to confirm.` };
  }
  return { canSubmit: true, blockedBecause: null };
}

export function killActionFor(orgKillActive: boolean): KillAction {
  return orgKillActive ? "resume" : "stop";
}
