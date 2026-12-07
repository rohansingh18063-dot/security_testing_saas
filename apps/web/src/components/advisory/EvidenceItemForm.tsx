"use client";

import { useState, type FormEvent } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { LIMITS, validateEvidence, type EvidenceFormValues } from "@/lib/advisory/evidence-rules";

const field = "min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Add one evidence item to a checklist slot. Validation here is a convenience; the API validates again. */
export function EvidenceItemForm({
  slotKey,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  slotKey: string;
  busy: boolean;
  error: unknown;
  onSubmit: (values: EvidenceFormValues) => Promise<void>;
  onCancel: () => void;
}) {
  const [v, setV] = useState<EvidenceFormValues>({
    kind: "link",
    title: "",
    note: "",
    linkUrl: "",
    attestationText: "",
    ownerLabel: "",
    evidenceDate: todayIso(),
    expiresAt: "",
  });
  const [errs, setErrs] = useState<ReturnType<typeof validateEvidence>["errors"]>({});
  const set = <K extends keyof EvidenceFormValues>(k: K, val: EvidenceFormValues[K]) => setV((p) => ({ ...p, [k]: val }));
  const id = (n: string) => `ev-${slotKey}-${n}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateEvidence(v);
    setErrs(r.errors);
    if (!r.ok) return;
    try {
      await onSubmit(v);
    } catch {
      // Surfaced through the `error` prop by the mutation; keep the form open.
    }
  }
  const Err = ({ k }: { k: keyof EvidenceFormValues }) =>
    errs[k] ? (
      <p role="alert" className="text-sm text-security-rose-900">
        {errs[k]}
      </p>
    ) : null;

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h4 className="font-heading text-base font-semibold">Add evidence</h4>
      <p className="text-sm text-slate-700">
        Point to where your evidence is. Do not paste passwords, keys or tokens. We store what you write and do not verify it.
      </p>

      <div className="space-y-1">
        <label htmlFor={id("kind")} className="text-sm font-medium">Type</label>
        <select id={id("kind")} className={field} value={v.kind} onChange={(e) => set("kind", e.target.value === "attestation" ? "attestation" : "link")}>
          <option value="link">A link (https only)</option>
          <option value="attestation">A written statement</option>
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor={id("title")} className="text-sm font-medium">Title</label>
        <input id={id("title")} className={field} value={v.title} maxLength={LIMITS.title} onChange={(e) => set("title", e.target.value)} aria-invalid={!!errs.title} />
        <Err k="title" />
      </div>

      {v.kind === "link" ? (
        <div className="space-y-1">
          <label htmlFor={id("url")} className="text-sm font-medium">Link</label>
          <input id={id("url")} className={field} value={v.linkUrl} maxLength={LIMITS.url} onChange={(e) => set("linkUrl", e.target.value)} aria-invalid={!!errs.linkUrl} />
          <Err k="linkUrl" />
        </div>
      ) : (
        <div className="space-y-1">
          <label htmlFor={id("att")} className="text-sm font-medium">Statement</label>
          <textarea id={id("att")} className={field} rows={3} value={v.attestationText} maxLength={LIMITS.attestation} onChange={(e) => set("attestationText", e.target.value)} aria-invalid={!!errs.attestationText} />
          <Err k="attestationText" />
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor={id("note")} className="text-sm font-medium">Note (optional)</label>
        <textarea id={id("note")} className={field} rows={2} value={v.note} maxLength={LIMITS.note} onChange={(e) => set("note", e.target.value)} aria-invalid={!!errs.note} />
        <Err k="note" />
      </div>

      <div className="space-y-1">
        <label htmlFor={id("owner")} className="text-sm font-medium">Who owns it (name or team)</label>
        <input id={id("owner")} className={field} value={v.ownerLabel} maxLength={LIMITS.owner} onChange={(e) => set("ownerLabel", e.target.value)} aria-invalid={!!errs.ownerLabel} />
        <Err k="ownerLabel" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={id("date")} className="text-sm font-medium">Evidence date</label>
          <input id={id("date")} type="date" className={field} value={v.evidenceDate} onChange={(e) => set("evidenceDate", e.target.value)} aria-invalid={!!errs.evidenceDate} />
          <Err k="evidenceDate" />
        </div>
        <div className="space-y-1">
          <label htmlFor={id("exp")} className="text-sm font-medium">Look at it again by</label>
          <input id={id("exp")} type="date" className={field} value={v.expiresAt} onChange={(e) => set("expiresAt", e.target.value)} aria-invalid={!!errs.expiresAt} />
          <Err k="expiresAt" />
        </div>
      </div>

      {error ? <ErrorNotice title="Could not save" error={error} /> : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy}
          className="min-h-[44px] rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700"
        >
          {busy ? "Saving..." : "Save"}
        </button>
        <button type="button" onClick={onCancel} className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50">
          Cancel
        </button>
      </div>
    </form>
  );
}
