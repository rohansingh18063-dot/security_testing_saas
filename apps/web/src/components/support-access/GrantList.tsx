"use client";

import { useEffect, useState } from "react";
import type { SupportGrantDto, SupportScope } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { ConfirmDialog, Empty, Section, StatusText, dangerBtn } from "@/components/enterprise/ui";
import { useRevokeSupportGrant } from "@/lib/enterprise/api";
import { REVOKE_PHRASE, countdown, effectiveState, splitGrants } from "@/lib/support-access/logic";

type Labels = Record<string, { label: string }> | undefined;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  return now;
}

function scopeText(g: SupportGrantDto, labels: Labels) {
  return `Scopes: ${g.scopes.map((s: SupportScope) => labels?.[s]?.label ?? s).join(", ")}${g.ticketRef ? ` | ticket ${g.ticketRef}` : ""}${g.staffId ? ` | staff ${g.staffId}` : " | any support staff"}`;
}

export function GrantList({ grants, labels }: { grants: SupportGrantDto[]; labels: Labels }) {
  const now = useNow();
  const revoke = useRevokeSupportGrant();
  const [revoking, setRevoking] = useState<SupportGrantDto | null>(null);
  const { active, history } = splitGrants(grants, now);
  return (
    <>
      <Section id="active-grants" title="Active access">
        {active.length === 0 ? <Empty>No access is active. Support cannot see anything about your account right now.</Empty> : (
          <ul className="space-y-3">
            {active.map((g) => (
              <li key={g.id} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusText tone="warn">Active</StatusText>
                  <span className="text-xs text-slate-700">{`${countdown(g.expiresAt, now)}, ends ${formatDateTime(g.expiresAt)}`}</span>
                </div>
                <p>{g.reason}</p>
                <p className="text-xs text-slate-700">{scopeText(g, labels)}</p>
                <button type="button" className={dangerBtn} onClick={() => setRevoking(g)}>Revoke now</button>
              </li>
            ))}
          </ul>
        )}
        {revoke.error ? <ErrorNotice title="Access was not revoked" error={revoke.error} /> : null}
      </Section>
      <Section id="grant-history" title="Grant history">
        {history.length === 0 ? <Empty>No earlier grants.</Empty> : (
          <ul className="space-y-3">
            {history.map((g) => {
              const st = effectiveState(g, now);
              return (
                <li key={g.id} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusText tone="neutral">{st === "expired" ? "Expired" : "Revoked"}</StatusText>
                    <span className="text-xs text-slate-700">{`Not usable. Granted ${formatDateTime(g.createdAt)}, ${st === "revoked" && g.revokedAt ? `revoked ${formatDateTime(g.revokedAt)}` : `ended ${formatDateTime(g.expiresAt)}`}`}</span>
                  </div>
                  <p>{g.reason}</p>
                  <p className="text-xs text-slate-700">{scopeText(g, labels)}</p>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      <ConfirmDialog
        open={revoking !== null}
        title="Revoke support access now?"
        phrase={REVOKE_PHRASE}
        confirmLabel="Revoke access"
        pending={revoke.isPending}
        onCancel={() => setRevoking(null)}
        onConfirm={() => revoking && revoke.mutate(revoking.id, { onSettled: () => setRevoking(null) })}
      >
        <p>Support loses access straight away. You can grant it again later.</p>
      </ConfirmDialog>
    </>
  );
}
