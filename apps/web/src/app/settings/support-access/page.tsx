"use client";

import Link from "next/link";
import { useState } from "react";
import { SUPPORT_GRANT_DEFAULT_HOURS, SUPPORT_GRANT_MAX_HOURS } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { Field, PageFrame, QueryBoundary, Section, inputCls, primaryBtn } from "@/components/enterprise/ui";
import { useCreateSupportGrant, useSupportActions, useSupportGrants, useSupportScopes } from "@/lib/enterprise/api";
import { validateGrantDraft } from "@/lib/enterprise/logic";
import { GrantList } from "@/components/support-access/GrantList";
import { ActionLog } from "@/components/support-access/ActionLog";
import { validateHours } from "@/lib/support-access/logic";
import type { SupportScope, SupportScopesResponse } from "@/lib/enterprise/types";

function GrantForm({ info }: { info: SupportScopesResponse["scopes"] }) {
  const create = useCreateSupportGrant();
  const [scopes, setScopes] = useState<SupportScope[]>([]);
  const [hours, setHours] = useState(String(SUPPORT_GRANT_DEFAULT_HOURS));
  const [reason, setReason] = useState("");
  const [ticketRef, setTicketRef] = useState("");
  const [staffId, setStaffId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ids = Object.keys(info) as SupportScope[];

  const submit = () => {
    const err = validateHours(hours) ?? validateGrantDraft({ scopes, hoursRaw: hours, reason, ticketRef, staffId });
    setError(err);
    if (err) return;
    create.mutate(
      { scopes, hours: Number(hours), reason: reason.trim(), ...(ticketRef.trim() ? { ticketRef: ticketRef.trim() } : {}), ...(staffId.trim() ? { staffId: staffId.trim() } : {}) },
      { onSuccess: () => { setReason(""); setTicketRef(""); setStaffId(""); setScopes([]); } },
    );
  };

  return (
    <Section id="grant" title="Give support temporary access">
      <p className="text-sm text-slate-800">Support can never be given your code, secret values or report contents through this page.</p>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What may support look at?</legend>
        {ids.map((id) => (
          <label key={id} className="flex min-h-[44px] items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={scopes.includes(id)} onChange={() => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} />
            <span>
              <span className="font-medium">{info[id].label}</span>
              <span className="block text-xs text-slate-700">{`Includes: ${info[id].includes}`}</span>
              <span className="block text-xs text-slate-700">{`Does not include: ${info[id].excludes}`}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field id="sup-hours" label="For how many hours" hint={`1 to ${SUPPORT_GRANT_MAX_HOURS}. Access ends by itself.`}>
        <input id="sup-hours" inputMode="numeric" className={`${inputCls} max-w-[8rem]`} value={hours} onChange={(e) => setHours(e.target.value)} />
      </Field>
      <Field id="sup-reason" label="Why does support need access?" hint="10 to 500 characters. Shown in the log.">
        <textarea id="sup-reason" className={`${inputCls} min-h-[96px] py-2`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      </Field>
      <Field id="sup-ticket" label="Ticket reference (optional)"><input id="sup-ticket" className={inputCls} value={ticketRef} onChange={(e) => setTicketRef(e.target.value)} maxLength={64} /></Field>
      <Field id="sup-staff" label="Only this staff member (optional)" hint="Leave empty to allow any support staff member.">
        <input id="sup-staff" className={inputCls} value={staffId} onChange={(e) => setStaffId(e.target.value)} maxLength={64} autoComplete="off" />
      </Field>
      {error ? <p role="alert" className="text-sm text-security-rose-900">{error}</p> : null}
      {create.error ? <ErrorNotice title="Access was not granted" error={create.error} /> : null}
      <button type="button" className={primaryBtn} disabled={create.isPending} onClick={submit}>{create.isPending ? "Granting..." : "Grant access"}</button>
    </Section>
  );
}

export default function SupportAccessPage() {
  const scopes = useSupportScopes();
  const grants = useSupportGrants();
  const actions = useSupportActions();
  return (
    <PageFrame
      path="/settings/support-access"
      title="Support access"
      intro={
        <>
          <p>Let our support staff look at limited information about your account for a short time, for example to help with a failed audit.</p>
          <p className="mt-1"><strong>No access by default.</strong> Support can see nothing unless you grant it here, for a fixed time. Expired or revoked grants cannot be used.</p>
          <p className="mt-1">Only owners can grant or revoke access. Access ends by itself, and everything support does or tries to do is listed here.</p>
        </>
      }
    >
      <QueryBoundary query={scopes} label="support access" forbiddenWhat="support access (owners only)">
        {(s) => <GrantForm info={s.scopes} />}
      </QueryBoundary>
      <QueryBoundary query={grants} label="grants" forbiddenWhat="support grants">{(g) => <GrantList grants={g.grants} labels={scopes.data?.scopes} />}</QueryBoundary>
      <Section id="actions" title="Recent staff activity">
        <QueryBoundary query={actions} label="support activity" forbiddenWhat="support activity">{(a) => <ActionLog actions={a.actions.slice(0, 10)} />}</QueryBoundary>
        <Link href="/settings/support-access/log" className="text-sm underline">Open the full access log</Link>
      </Section>
    </PageFrame>
  );
}
