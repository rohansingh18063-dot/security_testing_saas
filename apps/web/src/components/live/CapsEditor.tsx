"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { CAP_FIELDS, capsToInput, validateCaps, type CapsInput } from "@/lib/live/caps-form";
import { useUpdateLiveCaps } from "@/lib/live/api";
import type { LiveCaps } from "@/lib/live/types";

/**
 * Limits for one site. Lower is always allowed; the platform ceiling is shown next to each box and is not
 * negotiable. The effective limit per run can be lower still (kind of scan, organisation limit).
 */
export function CapsEditor({ targetId, caps }: { targetId: string; caps: LiveCaps }) {
  const [input, setInput] = useState<CapsInput>(capsToInput(caps));
  const [errors, setErrors] = useState<Partial<Record<keyof LiveCaps, string>>>({});
  const save = useUpdateLiveCaps();

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const v = validateCaps(input, caps);
        if (!v.ok) {
          setErrors(v.errors);
          return;
        }
        setErrors({});
        if (Object.keys(v.changed).length > 0) save.mutate({ id: targetId, body: { caps: v.changed } });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {CAP_FIELDS.map((f) => {
          const id = `cap-${targetId}-${f.key}`;
          return (
            <div key={f.key}>
              <label htmlFor={id} className="text-sm font-medium">
                {f.label} (max {f.max})
              </label>
              <input
                id={id}
                inputMode="numeric"
                value={input[f.key]}
                onChange={(e) => setInput({ ...input, [f.key]: e.target.value })}
                aria-invalid={errors[f.key] ? true : undefined}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-performance-amber-700"
              />
              {errors[f.key] ? <p className="mt-1 text-xs text-performance-amber-900">{errors[f.key]}</p> : null}
            </div>
          );
        })}
      </div>
      {save.error ? <ErrorNotice title="Could not save the limits" error={save.error} /> : null}
      <button
        type="submit"
        disabled={save.isPending}
        className="min-h-[44px] rounded-lg border border-performance-amber-700 px-4 text-sm font-medium hover:bg-performance-amber-50 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 disabled:opacity-50"
      >
        Save limits
      </button>
    </form>
  );
}
