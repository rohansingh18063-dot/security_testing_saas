"use client";

import { useState } from "react";
import { SUPPORT_GRANT_DEFAULT_HOURS, SUPPORT_GRANT_MAX_HOURS } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { ConfirmDialog, Empty, Field, PageFrame, QueryBoundary, Section, StatusText, dangerBtn, inputCls, primaryBtn } from "@/components/enterprise/ui";
import { useCreateSupportGrant, useRevokeSupportGrant, useSupportActions, useSupportGrants, useSupportScopes } from "@/lib/enterprise/api";
import { CONFIRM, validateGrantDraft } from "@/lib/enterprise/logic";
import type { SupportActionDto, SupportGrantDto, SupportScope, SupportScopesResponse } from "@/lib/enterprise/types";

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
    const err = validateGrantDraft({ scopes, hoursRaw: hours, reason, ticketRef, staffId });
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

function Grants({ grants, labels }: { grants: SupportGrantDto[]; labels: SupportScopesResponse["scopes"] | undefined }) {
  const revoke = useRevokeSupportGrant();
  const [revoking, setRevoking] = useState<SupportGrantDto | null>(null);
  return (
    <Section id="grants" title="Grants">
      {grants.length === 0 ? <Empty>No access has been granted.</Empty> : (
        <ul className="space-y-3">
          {grants.map((g) => (
            <li key={g.id} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusText tone={g.state === "active" ? "warn" : "neutral"}>{g.state === "active" ? "Active" : g.state === "expired" ? "Expired" : "Revoked"}</StatusText>
                <span className="text-xs text-slate-700">{`Ends ${formatDateTime(g.expiresAt)}${g.revokedAt ? `, revoked ${formatDateTime(g.revokedAt)}` : ""}`}</span>
              </div>
              <p>{g.reason}</p>
              <p className="text-xs text-slate-700">{`Scopes: ${g.scopes.map((s) => labels?.[s]?.label ?? s).join(", ")}${g.ticketRef ? ` | ticket ${g.ticketRef}` : ""}${g.staffId ? ` | staff ${g.staffId}` : " | any support staff"}`}</p>
              {g.state === "active" ? <button type="button" className={dangerBtn} onClick={() => setRevoking(g)}>Revoke now</button> : null}
            </li>
          ))}
        </ul>
      )}
      {revoke.error ? <ErrorNotice title="Access was not revoked" error={revoke.error} /> : null}
      <ConfirmDialog
        open={revoking !== null}
        title="Revoke support access now?"
        phrase={CONFIRM.supportRevoke}
        confirmLabel="Revoke access"
        pending={revoke.isPending}
        onCancel={() => setRevoking(null)}
        onConfirm={() => revoking && revoke.mutate(revoking.id, { onSettled: () => setRevoking(null) })}
      >
        <p>Support loses access straight away. You can grant it again later.</p>
      </ConfirmDialog>
    </Section>
  );
}

function Actions({ actions }: { actions: SupportActionDto[] }) {
  return (
    <Section id="actions" title="What support did">
      {actions.length === 0 ? <Empty>Support has not used any access.</Empty> : (
        <ul className="space-y-2">
          {actions.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
              <StatusText tone={a.outcome === "allowed" ? "neutral" : "bad"}>{a.outcome === "allowed" ? "Allowed" : "Refused"}</StatusText>
              <span>{`${a.action} (${a.scope})`}</span>
              <span className="text-xs text-slate-700">{`${a.staffId}, ${formatDateTime(a.createdAt)}${a.resourceType ? `, ${a.resourceType}` : ""}${a.denialReason ? `, ${a.denialReason}` : ""}`}</span>
            </li>
          ))}
        </ul>
      )}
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
          <p className="mt-1">Only owners can grant or revoke access. Access ends by itself, and everything support does or tries to do is listed here.</p>
        </>
      }
    >
      <QueryBoundary query={scopes} label="support access" forbiddenWhat="support access (owners only)">
        {(s) => <GrantForm info={s.scopes} />}
      </QueryBoundary>
      <QueryBoundary query={grants} label="grants" forbiddenWhat="support grants">{(g) => <Grants grants={g.grants} labels={scopes.data?.scopes} />}</QueryBoundary>
      <QueryBoundary query={actions} label="support activity" forbiddenWhat="support activity">{(a) => <Actions actions={a.actions} />}</QueryBoundary>
    </PageFrame>
  );
}
