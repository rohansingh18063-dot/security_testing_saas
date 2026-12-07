"use client";

import type { OrgPolicyDto } from "@audit/shared";
import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useUpdatePolicy } from "@/lib/settings-api";
import { primaryBtn, inputCls } from "./SettingsFrame";
import { describeSourceRetention, MAX_RETENTION_DAYS, parseDays } from "./policy-format";

export function RetentionForm({ policy, canEdit }: { policy: OrgPolicyDto; canEdit: boolean }) {
  const [src, setSrc] = useState(String(policy.sourceRetentionDays));
  const [rep, setRep] = useState(String(policy.reportRetentionDays));
  const [saved, setSaved] = useState(false);
  const update = useUpdatePolicy();

  const srcDays = parseDays(src, 0);
  const repDays = parseDays(rep, 1);
  const dirty = srcDays !== policy.sourceRetentionDays || repDays !== policy.reportRetentionDays;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || srcDays === undefined || repDays === undefined) return;
    setSaved(false);
    update.mutate(
      { sourceRetentionDays: srcDays, reportRetentionDays: repDays },
      { onSuccess: () => setSaved(true) },
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6" aria-label="Retention">
      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="src-days" className="font-semibold">
          Keep raw source for (days)
        </label>
        <input
          id="src-days"
          inputMode="numeric"
          value={src}
          disabled={!canEdit}
          onChange={(e) => {
            setSrc(e.target.value);
            setSaved(false);
          }}
          aria-invalid={srcDays === undefined}
          aria-describedby="src-help"
          className={`${inputCls} max-w-xs`}
        />
        <p id="src-help" className={`text-sm ${srcDays === undefined ? "text-security-rose-700" : "text-slate-700"}`}>
          {srcDays === undefined
            ? `Enter a whole number from 0 to ${MAX_RETENTION_DAYS}.`
            : `${describeSourceRetention(srcDays)} Findings and reports are kept either way. Use 0 to delete the source right after each audit.`}
        </p>
      </section>

      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="rep-days" className="font-semibold">
          Keep reports for (days)
        </label>
        <input
          id="rep-days"
          inputMode="numeric"
          value={rep}
          disabled={!canEdit}
          onChange={(e) => {
            setRep(e.target.value);
            setSaved(false);
          }}
          aria-invalid={repDays === undefined}
          aria-describedby="rep-help"
          className={`${inputCls} max-w-xs`}
        />
        <p id="rep-help" className={`text-sm ${repDays === undefined ? "text-security-rose-700" : "text-slate-700"}`}>
          {repDays === undefined
            ? `Enter a whole number from 1 to ${MAX_RETENTION_DAYS}.`
            : "Generated report files stop being downloadable after this many days."}
        </p>
      </section>

      {update.error ? <ErrorNotice title="Could not save retention" error={update.error} /> : null}
      {saved ? (
        <p role="status" className="text-sm text-settings-cyan-900">
          Retention saved.
        </p>
      ) : null}
      {canEdit ? (
        <button
          type="submit"
          disabled={!dirty || srcDays === undefined || repDays === undefined || update.isPending}
          className={primaryBtn}
        >
          {update.isPending ? "Saving..." : "Save retention"}
        </button>
      ) : null}
    </form>
  );
}
