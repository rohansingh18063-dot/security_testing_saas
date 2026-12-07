// Text-only rendering. Every value is a React text node. No data is invented: with no assessment available every
// control is shown as "Not assessed".
import Link from "next/link";
import { COMPLIANCE_DISCLAIMER } from "@audit/shared";
import { Empty, Section, StatusText } from "@/components/enterprise/ui";
import { API_GAPS, EVIDENCE_SOURCES, READINESS_LABEL, buildControlViews, ownerActionsFor, summarise } from "@/lib/compliance/logic";
import type { ControlView, Readiness, Role } from "@/lib/compliance/logic";
import type { GapAssessment } from "@audit/shared";

const TONE: Record<Readiness, "good" | "bad" | "neutral"> = { met: "good", not_met: "bad", not_assessed: "neutral" };

export function NotAttestedNotice() {
  return (
    <div role="note" className="space-y-1 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-sm text-findings-orange-900">
      <p className="font-semibold">This product is NOT SOC 2 attested.</p>
      <p>This page helps you collect evidence only. It is not a SOC 2 report and does not say that any control works. Only an independent auditor can do that.</p>
      <p className="text-xs">{COMPLIANCE_DISCLAIMER}</p>
    </div>
  );
}

export function ControlRow({ view }: { view: ControlView }) {
  const { control: c, readiness } = view;
  return (
    <li className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-sm font-medium">
        {`${c.id}: ${c.title} `}
        <StatusText tone={TONE[readiness]}>{READINESS_LABEL[readiness]}</StatusText>
      </p>
      <p className="text-xs text-slate-700">{c.description}</p>
      <p className="text-xs text-slate-700">{`Criteria (starting point, an auditor confirms): ${c.criteria.join(", ")}`}</p>
      <p className="text-xs text-slate-700">
        {c.productEvidence ? `Evidence the product can produce: ${c.productEvidence}` : "Evidence the product can produce: none yet. A manual record is needed."}
      </p>
      <p className="text-xs text-slate-700">{view.evidenceRef ? `Evidence record: ${view.evidenceRef}` : "Evidence on file: none shown to you."}</p>
      {view.basis === "customer_attested" ? (
        <p className="text-xs text-slate-700">Customer-attested: recorded by your organisation, not checked by us or an auditor.</p>
      ) : null}
    </li>
  );
}

export function ControlList({ assessment, views: given, notice }: { assessment?: GapAssessment | null; views?: ControlView[]; notice?: string }) {
  const views = given ?? buildControlViews(assessment);
  const s = summarise(views);
  return (
    <Section id="controls" title="Controls">
      <p className="text-sm" data-testid="summary">
        {`${s.total} controls in the catalogue. Met: ${s.met}. Not met: ${s.not_met}. Not assessed: ${s.not_assessed}.`}
      </p>
      {notice ? <p className="text-sm text-slate-800" data-testid="source-notice">{notice}</p> : null}
      {assessment || given ? null : (
        <p className="text-sm text-slate-800">
          No assessment is available to your account, so every control is shown as not assessed. Not assessed is not the same as met.
        </p>
      )}
      <ul className="space-y-2">
        {views.map((v) => (
          <ControlRow key={v.control.id} view={v} />
        ))}
      </ul>
    </Section>
  );
}

export function EvidenceList() {
  return (
    <Section id="evidence" title="Evidence list">
      <Empty>
        No evidence records are available to your account on this screen. The records of your organisation are not loaded here, so
        nothing is listed; that does not mean none exists.
      </Empty>
      <h3 className="text-sm font-semibold">Evidence you can already collect yourself</h3>
      <ul className="space-y-2">
        {EVIDENCE_SOURCES.map((e) => (
          <li key={e.href} className="text-sm">
            <Link href={e.href} className="underline">{e.label}</Link>
            {`: ${e.note} Relevant controls: ${e.controls}.`}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function OwnerActions({ viewer }: { viewer?: Role }) {
  const actions = ownerActionsFor(viewer);
  return (
    <Section id="actions" title="Export and owner actions">
      {actions.length === 0 ? (
        <Empty>
          There is no report download and no owner action here, because the server offers none to customers yet. The audit
          log CSV export (Settings, Audit log) is the one export that exists today.
        </Empty>
      ) : (
        <ul>
          {actions.map((a) => (
            <li key={a.id}>{a.label}</li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function ApiGaps() {
  return (
    <Section id="gaps" title="What this page cannot show yet">
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {API_GAPS.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
    </Section>
  );
}
