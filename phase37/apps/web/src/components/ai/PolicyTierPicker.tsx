"use client";

import { NEVER_SENT, STANDARD_TERMS_TEXT, TIERS } from "@/lib/ai/tiers";
import type { LlmPolicyTier } from "@/lib/ai/types";

/**
 * Radio group for the data-handling tier. Each option says what leaves the
 * platform. Choosing Standard reveals the explicit acceptance wording and a
 * checkbox that must be ticked (the page enforces it before saving).
 */
export function PolicyTierPicker({
  value,
  onChange,
  available,
  accepted,
  onAcceptedChange,
  needsAcceptance,
  disabled,
}: {
  value: LlmPolicyTier | null;
  onChange: (t: LlmPolicyTier) => void;
  available?: readonly LlmPolicyTier[];
  accepted: boolean;
  onAcceptedChange: (v: boolean) => void;
  needsAcceptance: boolean;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="font-heading text-lg font-semibold">How may your data be handled?</legend>
      <div className="space-y-3">
        {TIERS.map((t) => {
          const offered = !available || available.includes(t.tier);
          const id = `ai-tier-${t.tier}`;
          return (
            <label
              key={t.tier}
              htmlFor={id}
              className={`block cursor-pointer space-y-1 rounded-xl border p-4 ${
                value === t.tier ? "border-settings-cyan-700 bg-settings-cyan-50" : "border-slate-200 bg-white"
              } ${offered ? "" : "opacity-60"}`}
            >
              <span className="flex items-start gap-3">
                <input
                  id={id}
                  type="radio"
                  name="ai-tier"
                  className="mt-1 h-5 w-5"
                  checked={value === t.tier}
                  disabled={!offered}
                  onChange={() => onChange(t.tier)}
                />
                <span className="space-y-1">
                  <span className="block text-sm font-semibold">{t.title}</span>
                  <span className="block text-sm text-slate-800">{t.summary}</span>
                  <span className="block text-sm text-slate-800">
                    <span className="font-medium">What leaves the platform: </span>
                    {t.leaves}
                  </span>
                  <span className="block text-sm text-slate-800">
                    <span className="font-medium">Afterwards: </span>
                    {t.after}
                  </span>
                  {!offered ? <span className="block text-xs text-slate-700">Not offered on this platform.</span> : null}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800">
        <p className="font-medium">What is never sent, whichever you choose</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {NEVER_SENT.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>

      {value === "standard" && needsAcceptance ? (
        <div className="space-y-2 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-sm text-findings-orange-900">
          <p className="font-semibold">Your acceptance is needed for the Standard tier</p>
          <p>{STANDARD_TERMS_TEXT}</p>
          <label className="flex min-h-[44px] items-start gap-3">
            <input type="checkbox" className="mt-1 h-5 w-5" checked={accepted} onChange={(e) => onAcceptedChange(e.target.checked)} />
            <span>I have read the statement above and I accept it for my organisation.</span>
          </label>
        </div>
      ) : null}
    </fieldset>
  );
}
