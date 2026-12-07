"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { KILL_CONFIRM_WORD, killActionFor, killSubmitState } from "@/lib/live/kill-switch";
import { useOrgKillSwitch } from "@/lib/live/api";
import type { LiveSettingsDto } from "@/lib/live/types";

const inputCls =
  "min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-performance-amber-700";

/** Presentational confirm form. The submit button is disabled until the typed word matches (see kill-switch.ts). */
export function KillSwitchForm({
  orgKillActive,
  globalKillActive,
  typed,
  reason,
  pending,
  onTyped,
  onReason,
  onSubmit,
  onCancel,
}: {
  orgKillActive: boolean;
  globalKillActive: boolean;
  typed: string;
  reason: string;
  pending: boolean;
  onTyped: (v: string) => void;
  onReason: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const action = killActionFor(orgKillActive);
  const state = killSubmitState({ orgKillActive, globalKillActive, typed, pending });
  const word = KILL_CONFIRM_WORD[action];
  return (
    <form
      className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4"
      data-testid="kill-confirm"
      onSubmit={(e) => {
        e.preventDefault();
        // Re-checked on submit so Enter in the text box cannot bypass a disabled button.
        if (state.canSubmit) onSubmit();
      }}
    >
      <p className="text-sm">
        {action === "stop"
          ? "This stops every live scan for your organisation right away and blocks new ones. Running scans are told to stop. Any member can do this."
          : "This allows live scans for your organisation to start again. Real traffic will be sent to your verified sites. Only an owner can do this."}
      </p>
      <div>
        <label htmlFor="kill-reason" className="text-sm font-medium">
          Reason (optional)
        </label>
        <input id="kill-reason" className={inputCls} maxLength={500} value={reason} onChange={(e) => onReason(e.target.value)} autoComplete="off" />
      </div>
      <div>
        <label htmlFor="kill-typed" className="text-sm font-medium">
          Type {word} to confirm
        </label>
        <input id="kill-typed" data-testid="kill-typed" className={inputCls} value={typed} onChange={(e) => onTyped(e.target.value)} autoComplete="off" />
      </div>
      {state.blockedBecause ? <p className="text-xs text-slate-700">{state.blockedBecause}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          data-testid="kill-submit"
          disabled={!state.canSubmit}
          className="min-h-[44px] rounded-lg border border-performance-amber-700 bg-performance-amber-100 px-4 text-sm font-medium text-performance-amber-900 hover:bg-performance-amber-200 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {action === "stop" ? "Stop all live scans" : "Resume live scans"}
        </button>
        <button type="button" onClick={onCancel} className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Kill switch panel: one button opens the confirm step; nothing is sent until the word is typed. */
export function KillSwitchPanel({ settings }: { settings: LiveSettingsDto }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [stoppedLeases, setStoppedLeases] = useState<number | null>(null);
  const mutation = useOrgKillSwitch();
  const action = killActionFor(settings.orgKillActive);

  const close = () => {
    setOpen(false);
    setTyped("");
    setReason("");
  };

  return (
    <section aria-labelledby="kill-title" className="space-y-3">
      <h2 id="kill-title" className="font-heading text-lg font-semibold">
        Emergency stop
      </h2>
      <p className="text-sm text-slate-700">
        {settings.orgKillActive ? "Live scans are stopped for your organisation." : "Use this if a scan is causing trouble. It works even when no scan is running."}
        {settings.globalKillActive ? " The platform-wide stop is also on." : ""}
      </p>
      {mutation.error ? <ErrorNotice title="Could not change the stop" error={mutation.error} /> : null}
      {stoppedLeases !== null ? (
        <p role="status" className="text-sm" data-testid="kill-result">
          The stop is on. {stoppedLeases} running scan{stoppedLeases === 1 ? " was" : "s were"} told to stop.
        </p>
      ) : null}
      {open ? (
        <KillSwitchForm
          orgKillActive={settings.orgKillActive}
          globalKillActive={settings.globalKillActive}
          typed={typed}
          reason={reason}
          pending={mutation.isPending}
          onTyped={setTyped}
          onReason={setReason}
          onCancel={close}
          onSubmit={() =>
            mutation.mutate(
              { active: action === "stop", ...(reason.trim() ? { reason: reason.trim() } : {}) },
              {
                onSuccess: (r) => {
                  setStoppedLeases(action === "stop" ? (r?.killedLeases ?? 0) : null);
                  close();
                },
              },
            )
          }
        />
      ) : (
        <button
          type="button"
          data-testid="kill-open"
          onClick={() => setOpen(true)}
          className="min-h-[44px] rounded-lg border border-performance-amber-700 bg-performance-amber-50 px-4 text-sm font-medium text-performance-amber-900 hover:bg-performance-amber-100 focus:outline-none focus:ring-2 focus:ring-performance-amber-700"
        >
          {action === "stop" ? "Stop all live scans…" : "Resume live scans…"}
        </button>
      )}
    </section>
  );
}
