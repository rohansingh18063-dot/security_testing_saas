"use client";

// Live (per-organisation) readiness. Talks to /v1/compliance/* with the owner session. Static catalogue is used ONLY as a
// labelled fallback while loading or when the API errors; it shows every control as not assessed, never as met.
import { useCallback, useEffect, useState } from "react";
import { COMPLIANCE_CATALOGUE, EVIDENCE_KINDS, NOT_ATTESTED_STATEMENT, ORG_EVIDENCE_LIMITS } from "@audit/shared";
import type { OrgControlState, OrgEvidenceDto } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { Empty, Field, Section, inputCls, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import { ApiError } from "@/lib/api-client";
import { downloadReport, getControls, getEvidence, postEvidence } from "@/lib/compliance/api";
import type { ReportFormat } from "@/lib/compliance/api";
import { evidenceDraftError, toEvidenceRequest, viewsFromServer } from "@/lib/compliance/logic";
import type { EvidenceDraft } from "@/lib/compliance/logic";
import { ControlList, EvidenceList } from "./ComplianceView";

type Load =
  | { state: "loading" }
  | { state: "ok"; controls: OrgControlState[]; evidence: OrgEvidenceDto[] }
  | { state: "forbidden" }
  | { state: "error"; error: unknown };

export const FALLBACK_NOTICE =
  "Static catalogue shown as a fallback: your organisation's readiness could not be loaded from the server, so every control is shown as not assessed. This is not your real state.";
export const LOADING_NOTICE = "Loading your organisation's readiness. Until it loads, the static catalogue is shown with every control not assessed.";

const EMPTY_DRAFT: EvidenceDraft = { controlId: "", kind: "", title: "", note: "", link: "", collectedAt: "" };

export function EvidenceForm({ onAdded }: { onAdded: () => void }) {
  const [d, setD] = useState<EvidenceDraft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<unknown>(null);
  const control = COMPLIANCE_CATALOGUE.find((c) => c.id === d.controlId);
  const set = (k: keyof EvidenceDraft) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value, ...(k === "controlId" ? { kind: "" } : {}) }));

  const submit = async () => {
    const err = evidenceDraftError(d);
    setError(err);
    setServerError(null);
    if (err) return;
    setBusy(true);
    try {
      await postEvidence(toEvidenceRequest(d) as never);
      setD(EMPTY_DRAFT);
      onAdded();
    } catch (e) {
      setServerError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="add-evidence" title="Record evidence (customer-attested)">
      <p className="text-sm text-slate-800">
        Add a link to where your evidence is kept. A control only counts as met while a current record exists. These records are
        customer-attested: you say it, we do not check it. Records cannot be edited or deleted; add a newer one instead. Do not paste secrets.
      </p>
      <Field id="ev-control" label="Control">
        <select id="ev-control" className={inputCls} value={d.controlId} onChange={set("controlId")}>
          <option value="">Choose a control</option>
          {COMPLIANCE_CATALOGUE.map((c) => (
            <option key={c.id} value={c.id}>{`${c.id}: ${c.title}`}</option>
          ))}
        </select>
      </Field>
      <Field id="ev-kind" label="Kind of evidence">
        <select id="ev-kind" className={inputCls} value={d.kind} onChange={set("kind")} disabled={!control}>
          <option value="">Choose a kind</option>
          {(control?.kinds ?? EVIDENCE_KINDS).map((k) => (
            <option key={k} value={k}>{k.replace(/_/g, " ")}</option>
          ))}
        </select>
      </Field>
      <Field id="ev-title" label="Title" hint={`3 to ${ORG_EVIDENCE_LIMITS.titleMax} characters.`}>
        <input id="ev-title" className={inputCls} value={d.title} onChange={set("title")} maxLength={ORG_EVIDENCE_LIMITS.titleMax} />
      </Field>
      <Field id="ev-link" label="Link (https)" hint="Where the evidence is kept. No user name or password in the link.">
        <input id="ev-link" className={inputCls} value={d.link} onChange={set("link")} maxLength={ORG_EVIDENCE_LIMITS.linkMax} autoComplete="off" />
      </Field>
      <Field id="ev-note" label="Note (optional)" hint={`Up to ${ORG_EVIDENCE_LIMITS.noteMax} characters.`}>
        <textarea id="ev-note" className={`${inputCls} min-h-[80px] py-2`} value={d.note} onChange={set("note")} maxLength={ORG_EVIDENCE_LIMITS.noteMax} />
      </Field>
      <Field id="ev-date" label="Date collected">
        <input id="ev-date" type="date" className={`${inputCls} max-w-[12rem]`} value={d.collectedAt} onChange={set("collectedAt")} />
      </Field>
      {error ? <p role="alert" className="text-sm text-security-rose-900">{error}</p> : null}
      {serverError ? <ErrorNotice title="Evidence was not recorded" error={serverError} /> : null}
      <button type="button" className={primaryBtn} disabled={busy} onClick={() => void submit()}>{busy ? "Recording..." : "Record evidence"}</button>
    </Section>
  );
}

export function ReportDownload() {
  const [error, setError] = useState<unknown>(null);
  const go = async (f: ReportFormat) => {
    setError(null);
    try {
      await downloadReport(f);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Section id="report" title="Readiness report">
      <p className="text-sm text-slate-800">{NOT_ATTESTED_STATEMENT}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quietBtn} onClick={() => void go("csv")}>Download report (CSV)</button>
        <button type="button" className={quietBtn} onClick={() => void go("json")}>Download report (JSON)</button>
      </div>
      {error ? <ErrorNotice title="Report was not downloaded" error={error} /> : null}
    </Section>
  );
}

export function EvidenceRecords({ evidence }: { evidence: OrgEvidenceDto[] }) {
  return (
    <Section id="evidence-records" title="Evidence recorded by your organisation">
      {evidence.length === 0 ? (
        <Empty>No evidence has been recorded for your organisation yet, so no control can be met.</Empty>
      ) : (
        <ul className="space-y-2">
          {evidence.map((e) => (
            <li key={e.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
              <p className="font-medium">{`${e.controlId}: ${e.title}`}</p>
              <p className="text-xs text-slate-700">{`Kind: ${e.kind.replace(/_/g, " ")}. Collected: ${e.collectedAt.slice(0, 10)}. Customer-attested.`}</p>
              <p className="break-all text-xs text-slate-700">{`Link: ${e.link}`}</p>
              {e.note ? <p className="text-xs text-slate-700">{e.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function ComplianceLive() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const refresh = useCallback(async () => {
    try {
      const [c, e] = await Promise.all([getControls(), getEvidence()]);
      setLoad({ state: "ok", controls: c.controls, evidence: e.evidence });
    } catch (error) {
      setLoad(error instanceof ApiError && error.status === 403 ? { state: "forbidden" } : { state: "error", error });
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (load.state === "ok") {
    return (
      <>
        <ControlList views={viewsFromServer(load.controls)} notice="Your organisation's state, from the server. Met means current customer-attested evidence is on file." />
        <EvidenceRecords evidence={load.evidence} />
        <EvidenceForm onAdded={() => void refresh()} />
        <ReportDownload />
      </>
    );
  }
  if (load.state === "forbidden") {
    return (
      <>
        <Section id="no-access" title="Owners only">
          <p role="status" className="text-sm">Only organisation owners can see readiness state, record evidence or download the report. Ask an owner.</p>
        </Section>
        <ControlList notice={FALLBACK_NOTICE} />
        <EvidenceList />
      </>
    );
  }
  return (
    <>
      {load.state === "error" ? <ErrorNotice title="Could not load your readiness" error={load.error} onRetry={() => void refresh()} /> : null}
      <ControlList notice={load.state === "loading" ? LOADING_NOTICE : FALLBACK_NOTICE} />
      <EvidenceList />
    </>
  );
}
