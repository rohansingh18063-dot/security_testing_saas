"use client";

import { useState } from "react";
import { canWithdraw, itemLabel, slotLabel } from "@/lib/advisory/evidence-rules";
import type { EvidenceFormValues } from "@/lib/advisory/evidence-rules";
import type { AdvisoryOverviewDto, EvidenceItemDto } from "@/lib/advisory/types";
import { EvidenceItemForm } from "./EvidenceItemForm";

export type ChecklistSlotDto = AdvisoryOverviewDto["checklist"][number];

// Deliberately no green "passed" look: current evidence uses a neutral sky box; expired is amber; none is dashed.
const STATE_BOX: Record<string, string> = {
  evidence_current: "border-reports-sky-200 bg-reports-sky-50 text-reports-sky-900",
  evidence_expired: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900",
  no_evidence: "border-dashed border-slate-400 bg-white text-slate-800",
};

export function SlotChip({ status }: { status: string }) {
  const known = status in STATE_BOX ? status : "no_evidence";
  return (
    <span data-advisory-state={known} className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${STATE_BOX[known]}`}>
      {slotLabel(status)}
    </span>
  );
}

/** Read-only evidence rows (exported for tests). Everything user-written is rendered as plain text, links included. */
export function EvidenceRows({ items, onWithdraw }: { items: EvidenceItemDto[]; onWithdraw?: (item: EvidenceItemDto) => void }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id} data-item-status={item.status} className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold">{item.title}</h4>
            <span className="text-xs text-slate-600">{itemLabel(item.status)}</span>
          </div>
          <p className="text-xs text-slate-600">
            Owner: {item.ownerLabel}. Evidence date {item.evidenceDate}, look again by {item.expiresAt}.
          </p>
          {item.kind === "link" && item.linkUrl ? <p className="break-all text-xs text-slate-700">Link (text only): {item.linkUrl}</p> : null}
          {item.attestationText ? <p className="whitespace-pre-wrap text-sm text-slate-800">{item.attestationText}</p> : null}
          {item.note ? <p className="whitespace-pre-wrap text-sm text-slate-800">{item.note}</p> : null}
          {onWithdraw && canWithdraw(item) ? (
            <button
              type="button"
              onClick={() => onWithdraw(item)}
              className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-500"
            >
              Withdraw
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** One checklist slot with its items and an add form. Saving never changes any audit result. */
export function SlotCard({
  slot,
  busy,
  error,
  onAdd,
  onWithdraw,
}: {
  slot: ChecklistSlotDto;
  busy: boolean;
  error: unknown;
  onAdd: (itemKey: string, values: EvidenceFormValues) => Promise<void>;
  onWithdraw: (item: EvidenceItemDto) => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-heading text-base font-semibold">{slot.label}</h3>
        <SlotChip status={slot.slotStatus} />
      </div>
      <p className="text-sm text-slate-700">{slot.help}</p>
      {slot.items.length > 0 ? <EvidenceRows items={slot.items} onWithdraw={onWithdraw} /> : null}
      {adding ? (
        <EvidenceItemForm
          slotKey={slot.itemKey}
          busy={busy}
          error={error}
          onCancel={() => setAdding(false)}
          onSubmit={async (values) => {
            await onAdd(slot.itemKey, values);
            setAdding(false);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="min-h-[44px] rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 focus:ring-offset-2"
        >
          Add evidence
        </button>
      )}
    </li>
  );
}

export function EvidenceChecklist({
  slots,
  busy,
  error,
  onAdd,
  onWithdraw,
}: {
  slots: ChecklistSlotDto[];
  busy: boolean;
  error: unknown;
  onAdd: (itemKey: string, values: EvidenceFormValues) => Promise<void>;
  onWithdraw: (item: EvidenceItemDto) => void;
}) {
  if (slots.length === 0) return <p className="text-sm text-slate-700">The API returned no checklist items for this area.</p>;
  return (
    <ul className="space-y-4">
      {slots.map((s) => (
        <SlotCard key={s.itemKey} slot={s} busy={busy} error={error} onAdd={onAdd} onWithdraw={onWithdraw} />
      ))}
    </ul>
  );
}
