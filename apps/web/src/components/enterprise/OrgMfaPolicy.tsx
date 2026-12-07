"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { useMyPermissions, useOrgMfaPolicy, useSaveOrgMfaPolicy } from "@/lib/enterprise/api";
import { CONFIRM, MFA_STATUS_TEXT, hasPermission, validateGraceDays } from "@/lib/enterprise/logic";
import type { MfaPolicyDto } from "@/lib/enterprise/types";
import { ConfirmDialog, Field, QueryBoundary, Section, StatusText, UnavailableNotice, inputCls, primaryBtn } from "./ui";

function PolicyForm({ policy }: { policy: MfaPolicyDto }) {
  const me = useMyPermissions();
  const save = useSaveOrgMfaPolicy();
  const [required, setRequired] = useState(policy.required);
  const [grace, setGrace] = useState(String(policy.graceDays));
  const [graceError, setGraceError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const canManage = hasPermission(me.data?.permissions, "mfa_policy.manage");

  useEffect(() => {
    setRequired(policy.required);
    setGrace(String(policy.graceDays));
  }, [policy.required, policy.graceDays]);

  const submit = () => {
    const g = validateGraceDays(grace);
    if (!g.ok) {
      setGraceError(g.error);
      return;
    }
    setGraceError(undefined);
    save.mutate({ required, graceDays: g.value });
  };
  // Switching the rule ON can block members at once (grace 0) or after the grace window: ask first.
  const turningOn = required && !policy.required;

  return (
    <>
      <p className="text-sm">{MFA_STATUS_TEXT[policy.you.status] ?? ""}</p>
      <ul className="space-y-1 text-sm">
        <li>Organisation rule: <StatusText tone={policy.required ? "warn" : "neutral"}>{policy.required ? "Two-factor required" : "Not required"}</StatusText></li>
        {policy.enforcedSince ? <li>Required since {formatDateTime(policy.enforcedSince)}</li> : null}
        {policy.graceEndsAt ? <li>Grace period ends {formatDateTime(policy.graceEndsAt)}</li> : null}
        <li>Your account: <StatusText tone={policy.you.mfaEnabled ? "good" : "neutral"}>{policy.you.mfaEnabled ? "Two-factor on" : "Two-factor off"}</StatusText></li>
      </ul>
      <label className="flex min-h-[44px] items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={required} onChange={(e) => setRequired(e.target.checked)} disabled={!canManage} />
        <span className="font-medium">Require two-factor sign-in for everyone in the organisation</span>
      </label>
      <Field id="mfa-grace" label="Grace period in days" error={graceError} hint="Members without two-factor can still sign in for this many days after the rule is switched on. 0 means they are blocked straight away and must set it up before they can sign in.">
        <input id="mfa-grace" inputMode="numeric" className={`${inputCls} max-w-[8rem]`} value={grace} onChange={(e) => setGrace(e.target.value)} disabled={!canManage} />
      </Field>
      {!canManage && me.data ? <p className="text-sm text-slate-800">You can read this rule but not change it. Changing it needs the &quot;Manage two-factor policy&quot; permission.</p> : null}
      <button
        type="button"
        className={primaryBtn}
        disabled={!canManage || save.isPending}
        onClick={() => {
          const g = validateGraceDays(grace);
          if (!g.ok) return setGraceError(g.error);
          if (turningOn) setConfirming(true);
          else submit();
        }}
      >
        {save.isPending ? "Saving..." : "Save rule"}
      </button>
      {save.isSuccess ? <p role="status" className="text-sm text-settings-cyan-900">Saved.</p> : null}
      {save.error ? <ErrorNotice title="The rule was not saved" error={save.error} /> : null}
      <ConfirmDialog
        open={confirming}
        title="Require two-factor sign-in?"
        phrase={CONFIRM.mfaEnforce}
        confirmLabel="Require two-factor"
        pending={save.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          submit();
        }}
      >
        <p>Members who have not set up two-factor lose access after the grace period ends (straight away if it is 0). They are guided to set it up when they sign in.</p>
      </ConfirmDialog>
      <UnavailableNotice feature="The count of members still without two-factor">
        <p>The server only reports your own two-factor state, not a list or count for other members.</p>
      </UnavailableNotice>
    </>
  );
}

/** Organisation two-factor rule: GET and PUT /mfa-policy. Shown on the Sign-in security page. */
export function OrgMfaPolicy() {
  const q = useOrgMfaPolicy();
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    try {
      setVerified(new URLSearchParams(window.location.search).get("sso") === "verified");
    } catch {
      setVerified(false);
    }
  }, []);
  return (
    <>
      {verified ? (
        <div role="status" className="space-y-1 rounded-xl border border-settings-cyan-200 bg-settings-cyan-50 p-4 text-sm text-settings-cyan-900">
          <p className="font-semibold">Test sign-in passed</p>
          <p>
            Your identity provider test worked. Go back to <Link className="underline" href="/settings/sso">Single sign-on</Link> to enforce it if you want to.
          </p>
        </div>
      ) : null}
      <Section id="org-mfa" title="Organisation two-factor rule">
        <QueryBoundary query={q} label="the two-factor rule">{(p) => <PolicyForm policy={p} />}</QueryBoundary>
      </Section>
    </>
  );
}
