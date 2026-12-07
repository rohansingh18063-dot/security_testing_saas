"use client";

import type { FindingDetailDto } from "@audit/shared";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { AiAnnotationPanel } from "@/components/ai/AiAnnotationPanel";
import { ActionDialog } from "@/components/findings/ActionDialog";
import { FixPromptButton } from "@/components/findings/FixPromptButton";
import { StatusChip } from "@/components/findings/StatusChip";
import {
  ACTION_LABEL,
  availableActions,
  describeSeverityBasis,
  eventLabel,
  fixText,
  SEVERITY_MEANING,
  sortEventsDesc,
  verificationEvidence,
  type FindingActionKey,
} from "@/components/findings/detail";
import { locationText, moduleName } from "@/components/findings/labels";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { MaskedValue } from "@/components/security/MaskedValue";
import { SeverityChip } from "@/components/security/deps/SeverityChip";
import { ApiError } from "@/lib/api-client";
import { useFinding, useFindingAction } from "@/lib/findings-api";
import { buildFixPrompt } from "@/lib/findings/fix-prompt";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
      <h2 id={id} className="font-heading text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function FindingDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const query = useFinding(id);
  const mutation = useFindingAction(id);
  const searchParams = useSearchParams();
  const [dialog, setDialog] = useState<FindingActionKey | null>(null);

  const trail = [{ label: "Findings", href: "/findings" }, { label: "Finding" }];
  // AI evidence links carry ?file=&startLine=&endLine=. Parsed defensively; shown as text only.
  const hlFile = searchParams?.get("file") ?? null;
  const hlStart = Number.parseInt(searchParams?.get("startLine") ?? "", 10);
  const hlEnd = Number.parseInt(searchParams?.get("endLine") ?? "", 10);

  if (query.isPending) {
    return (
      <div className="space-y-6">
        <PageHeader module="findings" title="Finding" trail={trail} />
        <div role="status" aria-label="Loading finding" className="h-40 animate-pulse rounded-xl bg-findings-orange-50" />
      </div>
    );
  }
  if (query.error || !query.data) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="space-y-6">
        <PageHeader module="findings" title="Finding" trail={trail} />
        {notFound ? (
          <p className="text-sm">
            This finding does not exist or you do not have access to it.{" "}
            <Link href="/findings" className="text-findings-orange-700 underline">
              Back to all findings
            </Link>
          </p>
        ) : (
          <ErrorNotice title="Could not load this finding" error={query.error} onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }

  const f: FindingDetailDto = query.data;
  const evidence = verificationEvidence(f.events);
  const basis = describeSeverityBasis(f.severityBasis);
  const fix = fixText(f.package);
  const actions = availableActions(f.status);
  const events = sortEventsDesc(f.events);
  const actionError = mutation.error instanceof ApiError ? mutation.error.message : mutation.error ? "The action failed. Please try again." : null;

  const submit = (input: { justification?: string; expiresAt?: string }) => {
    if (!dialog) return;
    mutation.mutate({ action: dialog, input }, { onSuccess: () => setDialog(null) });
  };
  const close = () => {
    setDialog(null);
    mutation.reset();
  };

  return (
    <div className="space-y-6">
      <PageHeader module="findings" title={f.title} trail={[{ label: "Findings", href: "/findings" }, { label: "Finding" }]} />

      <div className="flex flex-wrap items-center gap-3">
        <SeverityChip severity={f.severity} />
        <StatusChip status={f.status} hasEvidence={evidence !== null} />
        <span className="text-sm text-slate-700">{moduleName(f.moduleId)}</span>
        <span className="text-sm text-slate-700">Project: {f.projectName}</span>
      </div>

      {f.status === "verified_resolved" && evidence ? (
        <p className="rounded-xl border border-fixes-emerald-200 bg-fixes-emerald-50 p-3 text-sm text-fixes-emerald-900">
          Verified resolved on {formatDateTime(evidence.at)}: a later audit
          {evidence.auditId ? (
            <>
              {" ("}
              <Link href={`/audits/${encodeURIComponent(evidence.auditId)}`} className="underline">
                view audit
              </Link>
              {")"}
            </>
          ) : null}{" "}
          checked this area and no longer found it
          {evidence.scanner ? `, using ${evidence.scanner}${evidence.scannerVersion ? ` ${evidence.scannerVersion}` : ""}` : ""}.
        </p>
      ) : null}
      {f.status === "accepted_risk" && f.acceptedUntil ? (
        <p className="text-sm text-slate-800">Risk accepted until {formatDateTime(f.acceptedUntil)}.</p>
      ) : null}

      <section aria-label="Actions" className="space-y-2">
        {actions.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {actions.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => {
                  mutation.reset();
                  setDialog(a);
                }}
                className={`min-h-[44px] rounded-lg px-4 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2 ${
                  a === "acknowledge" ? "bg-findings-orange-700 text-white hover:bg-findings-orange-900" : "border border-slate-300 bg-white hover:bg-slate-50"
                }`}
              >
                {ACTION_LABEL[a]}
              </button>
            ))}
          </div>
        ) : null}
        <p className="text-xs text-slate-600">
          A finding cannot be marked resolved by hand. It becomes Verified resolved only when a later audit checks the same area and no longer finds it.
        </p>
        {!dialog && actionError ? <ErrorNotice title="The action did not go through" error={mutation.error} /> : null}
      </section>

      <Section id="what" title="What is it">
        <p className="whitespace-pre-line text-sm text-slate-800">{f.description || "No description was recorded for this finding."}</p>
        <p className="text-xs text-slate-600">Rule: {f.ruleId}</p>
      </Section>

      <Section id="why" title="Why it matters">
        <p className="text-sm text-slate-800">{SEVERITY_MEANING[f.severity] ?? "The severity of this finding is not recognised."}</p>
        {f.cwe.length > 0 || f.standards.owaspTop10.length > 0 ? (
          <ul className="flex flex-wrap gap-1">
            {f.cwe.map((c) => (
              <li key={c} className="rounded-md border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-xs">{c}</li>
            ))}
            {f.standards.owaspTop10.map((s) => (
              <li key={s} className="rounded-md border border-findings-orange-200 bg-findings-orange-50 px-1.5 py-0.5 text-xs">{s}</li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-600">No weakness category (CWE) or OWASP category is mapped to this finding.</p>
        )}
      </Section>

      <Section id="evidence" title="Evidence">
        <p className="font-mono text-sm break-all">{locationText(f.filePath, f.line)}</p>
        {hlFile && hlFile === f.filePath && Number.isInteger(hlStart) && hlStart > 0 ? (
          <p className="rounded-md bg-findings-orange-50 px-2 py-1 text-sm text-findings-orange-900" data-testid="evidence-highlight">
            Highlighted by the AI suggestion: lines {hlStart}
            {Number.isInteger(hlEnd) && hlEnd > hlStart ? ` to ${hlEnd}` : ""} of {hlFile}.
          </p>
        ) : null}
        {f.moduleId === "06" ? (
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <MaskedValue value={null} /> The secret itself is never stored or shown. Only where it is.
          </p>
        ) : f.package ? (
          <p className="text-sm text-slate-800">
            Package {f.package.name} ({f.package.ecosystem}), installed version {f.package.installedVersion}.
          </p>
        ) : null}
      </Section>

      <AiAnnotationPanel
        findingId={f.id}
        deterministic={
          <>
            <SeverityChip severity={f.severity} />
            <StatusChip status={f.status} hasEvidence={evidence !== null} />
          </>
        }
      />

      <Section id="severity" title="How severity was decided">
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[16rem_1fr]">
          {basis.lines.map((l) => (
            <div key={l.label} className="contents">
              <dt className="font-medium">{l.label}</dt>
              <dd className="text-slate-800">{l.value}</dd>
            </div>
          ))}
        </dl>
        {basis.unavailable.length > 0 ? (
          <p className="text-sm text-slate-800">
            These signals were not available, so they did not influence the result: {basis.unavailable.join(", ")}.
          </p>
        ) : null}
        {basis.adjustments.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
            {basis.adjustments.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-700">No adjustments were applied to the scanner&apos;s rating.</p>
        )}
        <p className="text-xs text-slate-600">
          Final severity: {f.severity}. Confidence: {f.confidence}.{basis.rubric ? ` Rubric version ${basis.rubric}.` : ""}
        </p>
      </Section>

      <Section id="fix" title="How to fix it">
        <p className="text-sm">
          <Link href={`/remediation?findingId=${encodeURIComponent(f.id)}`} className="text-findings-orange-700 underline">
            Open in the AI Fix Center
          </Link>
          . Suggested patches are never applied without your approval.
        </p>
        {fix ? (
          <p className="text-sm text-slate-800">{fix}</p>
        ) : f.moduleId === "06" ? (
          <p className="text-sm text-slate-800">
            Treat the secret as exposed: create a new one at the service that issued it, switch your app to the new one, then remove the old one. Deleting it from the code is not enough.
          </p>
        ) : (
          <p className="text-sm text-slate-800">
            Step-by-step fix guidance for this rule is not available yet. Review the code at the location above.
          </p>
        )}
        <FixPromptButton
          prompt={buildFixPrompt({
            title: f.title,
            ruleId: f.ruleId,
            severity: f.severity,
            status: f.status,
            filePath: f.filePath,
            line: f.line,
            description: f.description,
            cwe: f.cwe,
            evidence: f.package ? `Package ${f.package.name} (${f.package.ecosystem}), installed version ${f.package.installedVersion}.` : null,
            guidance: fix,
          })}
        />
      </Section>

      <Section id="history" title="History">
        <p className="text-sm text-slate-700">
          First detected {formatDateTime(f.firstDetectedAt)}. Last detected {formatDateTime(f.lastDetectedAt)}. Reopened {f.reopenCount} time{f.reopenCount === 1 ? "" : "s"}.
        </p>
        {events.length === 0 ? (
          <p className="text-sm text-slate-700">No history events were recorded.</p>
        ) : (
          <ol className="space-y-3 border-l-2 border-findings-orange-200 pl-4">
            {events.map((e) => (
              <li key={e.id}>
                <p className="text-sm font-medium">{eventLabel(e.type)}</p>
                <p className="text-xs text-slate-600">{formatDateTime(e.createdAt)}{e.actorUserId ? " by a team member" : " by the audit system"}</p>
                {e.justification ? <p className="whitespace-pre-line text-sm text-slate-800">Reason: {e.justification}</p> : null}
                {e.type === "verified" && typeof e.payload.scanner === "string" ? (
                  <p className="text-xs text-slate-600">
                    Evidence: {e.payload.scanner}
                    {typeof e.payload.scannerVersion === "string" ? ` ${e.payload.scannerVersion}` : ""}
                    {typeof e.payload.auditId === "string" ? `, audit ${e.payload.auditId}` : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section id="occurrences" title="Occurrences across audits">
        {f.occurrences.length === 0 ? (
          <p className="text-sm text-slate-700">No occurrences recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="text-slate-700">
                <tr>
                  <th scope="col" className="py-1 pr-3">Detected</th>
                  <th scope="col" className="py-1 pr-3">Location</th>
                  <th scope="col" className="py-1">Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {f.occurrences.map((o) => (
                  <tr key={o.auditId}>
                    <td className="whitespace-nowrap py-1 pr-3">{formatDateTime(o.detectedAt)}</td>
                    <td className="break-all py-1 pr-3 font-mono text-xs">{locationText(o.filePath, o.line)}</td>
                    <td className="py-1">
                      <Link href={`/audits/${encodeURIComponent(o.auditId)}`} className="text-findings-orange-700 underline">
                        View audit
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <ActionDialog action={dialog} busy={mutation.isPending} error={dialog ? actionError : null} onSubmit={submit} onClose={close} />
    </div>
  );
}
