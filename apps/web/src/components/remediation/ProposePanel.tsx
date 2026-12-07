"use client";

import Link from "next/link";
import { useState } from "react";
import { useProposeAi, useProposeTemplate, useTemplates } from "../../lib/remediation/api";
import { errorText } from "../../lib/remediation/guards";
import type { PatchDelivery, PatchDto, RemediationStatusDto } from "../../lib/remediation/types";

const btn =
  "min-h-[44px] rounded-lg bg-fixes-emerald-700 px-4 text-sm font-medium text-white hover:bg-fixes-emerald-900 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Ask for a fix for ONE finding (page opened with ?findingId=). Ready-made templates come from
 * GET /remediation/findings/:id/templates; an AI patch is POST /remediation/patches/ai and only when the server
 * switch is on. Either way the result is a proposal that a person must approve.
 */
export function ProposePanel({ findingId, status }: { findingId: string; status: RemediationStatusDto | undefined }) {
  const templates = useTemplates(findingId);
  const tpl = useProposeTemplate();
  const ai = useProposeAi();
  const [delivery, setDelivery] = useState<PatchDelivery>("zip_bundle");
  const [made, setMade] = useState<PatchDto | null>(null);
  const prAllowed = status?.remediationWriteEnabled === true;
  const aiAllowed = status?.aiPatchesEnabled === true;
  const err = tpl.error ?? ai.error;

  return (
    <section aria-labelledby="propose" className="space-y-3 rounded-xl border border-fixes-emerald-200 bg-fixes-emerald-50 p-4" data-testid="propose-panel">
      <h2 id="propose" className="font-heading text-lg font-semibold">
        Suggest a fix for this finding
      </h2>
      <div className="space-y-1">
        <label htmlFor="delivery" className="text-sm font-medium">
          How should the approved fix reach you?
        </label>
        <select
          id="delivery"
          value={delivery}
          onChange={(e) => setDelivery(e.target.value as PatchDelivery)}
          className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
        >
          <option value="zip_bundle">Patch file (you apply it yourself)</option>
          <option value="pull_request" disabled={!prAllowed}>
            Pull request on GitHub{prAllowed ? "" : " (switched off on this server)"}
          </option>
        </select>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold">Ready-made templates (no AI)</p>
        {templates.isPending ? (
          <p className="text-sm">Loading…</p>
        ) : templates.error ? (
          <p className="text-sm text-slate-700">{errorText(templates.error, "Templates could not be loaded.")}</p>
        ) : (templates.data ?? []).length === 0 ? (
          <p className="text-sm text-slate-700">No ready-made template matches this finding.</p>
        ) : (
          <ul className="space-y-2">
            {(templates.data ?? []).map((t) => (
              <li key={t.id} className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-sm font-medium">{t.title}</p>
                <p className="text-xs text-slate-600">Limits: {t.limits}</p>
                <button
                  type="button"
                  className={btn}
                  disabled={tpl.isPending}
                  onClick={() => tpl.mutate({ findingId, templateId: t.id, params: {}, delivery }, { onSuccess: setMade })}
                >
                  {tpl.isPending ? "Preparing…" : "Use this template"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1">
        <button type="button" className={btn} disabled={!aiAllowed || ai.isPending} onClick={() => ai.mutate({ findingId, delivery }, { onSuccess: setMade })}>
          {ai.isPending ? "Writing…" : "Ask AI for a fix"}
        </button>
        {!aiAllowed ? <p className="text-xs text-slate-600">AI-written fixes are switched off on this server. Templates still work.</p> : null}
      </div>

      {err ? (
        <p role="alert" className="text-sm text-security-rose-900">
          {errorText(err)}
        </p>
      ) : null}
      {made ? (
        <p role="status" className="text-sm">
          A proposal was created ({made.validationStatus === "passed" ? "automatic checks passed" : "automatic checks did not pass"}).{" "}
          <Link href={`/remediation/${encodeURIComponent(made.id)}`} className="text-fixes-emerald-700 underline">
            Open it to review
          </Link>
        </p>
      ) : null}
    </section>
  );
}
