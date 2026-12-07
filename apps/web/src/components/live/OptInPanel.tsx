"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useUpdateLiveOptIn } from "@/lib/live/api";
import { buildOptInBody } from "@/lib/live/opt-in";
import type { LiveSettingsDto } from "@/lib/live/types";

/** Organisation switch plus the agreement text exactly as the API provides it. Text only. */
export function OptInPanel({ settings }: { settings: LiveSettingsDto }) {
  const [accepted, setAccepted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const save = useUpdateLiveOptIn();

  const submit = (enable: boolean) => {
    const built = buildOptInBody(settings, enable, accepted);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError(null);
    save.mutate(built.body, { onSuccess: () => setAccepted(false) });
  };

  return (
    <section aria-labelledby="optin-title" className="space-y-3">
      <h2 id="optin-title" className="font-heading text-lg font-semibold">
        Live scanning for your organisation
      </h2>
      <p className="text-sm text-slate-700">
        Status: <span className="font-medium">{settings.optedIn ? "On" : "Off"}</span>. Agreement:{" "}
        <span className="font-medium">{settings.gateAcknowledged ? "accepted" : "not accepted"}</span>. It is off until an owner turns it on.
      </p>
      {!settings.gateAcknowledged ? (
        <div className="space-y-2 rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-performance-amber-900">
          <p className="text-sm font-semibold">Agreement (version {settings.ackVersion})</p>
          <p className="text-sm" data-testid="ack-text">
            {settings.ackText}
          </p>
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="h-5 w-5" data-testid="ack-checkbox" />I have read this and I accept it.
          </label>
        </div>
      ) : null}
      {formError ? <p role="alert" className="text-sm text-performance-amber-900">{formError}</p> : null}
      {save.error ? <ErrorNotice title="Could not save" error={save.error} /> : null}
      <button
        type="button"
        disabled={save.isPending || !settings.featureEnabled}
        data-testid="optin-submit"
        onClick={() => submit(!settings.optedIn)}
        className="min-h-[44px] rounded-lg border border-performance-amber-700 bg-performance-amber-100 px-4 text-sm font-medium text-performance-amber-900 hover:bg-performance-amber-200 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 disabled:opacity-50"
      >
        {settings.optedIn ? "Turn off live scanning" : "Turn on live scanning"}
      </button>
      {!settings.featureEnabled ? (
        <p className="text-xs text-slate-600" data-testid="optin-feature-off">
          The platform switch is off, so this setting cannot be changed right now. Nothing starts while it is off.
        </p>
      ) : (
        <p className="text-xs text-slate-600">Only an owner can change this setting.</p>
      )}
    </section>
  );
}
