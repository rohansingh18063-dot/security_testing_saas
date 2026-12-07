"use client";

import { useEffect, useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { ConfirmDialog, Field, PageFrame, QueryBoundary, SecretField, Section, StatusText, dangerBtn, inputCls, navigateToHttps, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import { useEnforceSso, useMyPermissions, useRemoveSso, useSaveSso, useSsoConfig, useStartSsoVerify } from "@/lib/enterprise/api";
import { CONFIRM, canEnforceSso, emptySsoForm, hasPermission, parseAllowedDomains, ssoFormFromDto, validateSso, type SsoFormErrors } from "@/lib/enterprise/logic";
import type { SsoConfigDto, SsoFormState } from "@/lib/enterprise/types";

function SsoBody({ cfg }: { cfg: SsoConfigDto }) {
  const me = useMyPermissions();
  const save = useSaveSso();
  const verify = useStartSsoVerify();
  const enforce = useEnforceSso();
  const remove = useRemoveSso();
  const [form, setForm] = useState<SsoFormState>(() => (cfg.configured ? ssoFormFromDto(cfg) : emptySsoForm()));
  const [errors, setErrors] = useState<SsoFormErrors>({});
  const [confirming, setConfirming] = useState<"enforce" | "remove" | null>(null);
  const [navError, setNavError] = useState<string | null>(null);

  const canManage = hasPermission(me.data?.permissions, "sso.manage");
  const canEnforce = hasPermission(me.data?.permissions, "sso.enforce");

  // Re-sync saved values after a refetch. The typed secret is always cleared.
  useEffect(() => {
    setForm(cfg.configured ? ssoFormFromDto(cfg) : emptySsoForm());
  }, [cfg.configured, cfg.issuer, cfg.clientId, cfg.hasClientSecret, cfg.enabled, cfg.jitEnabled, cfg.acceptIdpMfa, cfg.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof SsoFormState>(k: K, v: SsoFormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const onSave = () => {
    const errs = validateSso(form, cfg.configured ? cfg : null);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    const domains = parseAllowedDomains(form.allowedDomainsText);
    if (!domains.ok) return;
    save.mutate(
      {
        issuer: form.issuer.trim(),
        clientId: form.clientId.trim(),
        ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
        allowedDomains: domains.domains,
        jitEnabled: form.jitEnabled,
        acceptIdpMfa: form.acceptIdpMfa,
        enabled: form.enabled,
      },
      // The secret is emptied whether or not the save worked, and the mutation cache drops the request.
      { onSettled: () => { set("clientSecret", ""); save.reset(); } },
    );
  };

  const onVerify = () => {
    setNavError(null);
    verify.mutate(undefined, {
      onSuccess: (r) => {
        if (!navigateToHttps(r.redirectUrl)) setNavError("The sign-in address from the server was not a secure (https) address, so it was not opened.");
      },
    });
  };

  return (
    <>
      <Section id="sso-status" title="Status">
        <ul className="space-y-1 text-sm">
          <li>Configured: <StatusText tone={cfg.configured ? "good" : "neutral"}>{cfg.configured ? "Yes" : "No"}</StatusText></li>
          <li>Single sign-on switched on: <StatusText tone={cfg.enabled ? "good" : "neutral"}>{cfg.enabled ? "On" : "Off"}</StatusText></li>
          <li>
            Test sign-in:{" "}
            {cfg.verifiedAt ? <StatusText tone="good">{`Passed ${formatDateTime(cfg.verifiedAt)}`}</StatusText> : <StatusText tone="warn">Not tested yet</StatusText>}
          </li>
          <li>Password sign-in: <StatusText tone={cfg.enforceSso ? "warn" : "neutral"}>{cfg.enforceSso ? "Switched off for everyone" : "Allowed"}</StatusText></li>
          {cfg.updatedAt ? <li className="text-xs text-slate-700">Last saved {formatDateTime(cfg.updatedAt)}</li> : null}
        </ul>
      </Section>

      <Section id="sso-config" title="Identity provider">
        <p className="text-sm text-slate-800">Works with identity providers that support OpenID Connect. Details come from your provider&apos;s admin console.</p>
        <Field id="sso-redirect" label="Redirect address to register at your provider" hint="Copy this into your identity provider as the allowed redirect (callback) address.">
          <code id="sso-redirect" className="block max-w-xl break-all rounded-lg bg-slate-100 p-3 text-sm">{cfg.redirectUri}</code>
        </Field>
        <Field id="sso-issuer" label="Issuer address" error={errors.issuer}>
          <input id="sso-issuer" className={inputCls} value={form.issuer} onChange={(e) => set("issuer", e.target.value)} placeholder="https://login.example.com" autoComplete="off" disabled={!canManage} />
        </Field>
        <Field id="sso-client" label="Client ID" error={errors.clientId}>
          <input id="sso-client" className={inputCls} value={form.clientId} onChange={(e) => set("clientId", e.target.value)} autoComplete="off" disabled={!canManage} />
        </Field>
        <SecretField id="sso-secret" label="Client secret" isSet={cfg.hasClientSecret} value={form.clientSecret} onChange={(v) => set("clientSecret", v)} error={errors.clientSecret} />
        <Field id="sso-domains" label="Allowed email domains" error={errors.allowedDomains} hint="One per line. Only people whose email ends in exactly one of these can sign in. A subdomain must be listed on its own.">
          <textarea id="sso-domains" className={`${inputCls} min-h-[96px] py-2`} value={form.allowedDomainsText} onChange={(e) => set("allowedDomainsText", e.target.value)} disabled={!canManage} spellCheck={false} />
        </Field>
        <label className="flex min-h-[44px] items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={form.jitEnabled} onChange={(e) => set("jitEnabled", e.target.checked)} disabled={!canManage} />
          <span>
            <span className="font-medium">Create accounts on first sign-in</span>
            <span className="block text-xs text-slate-700">New people get the plain member role, never owner. Turn this off to require an invitation first.</span>
          </span>
        </label>
        <label className="flex min-h-[44px] items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={form.acceptIdpMfa} onChange={(e) => set("acceptIdpMfa", e.target.checked)} disabled={!canManage} />
          <span>
            <span className="font-medium">Trust my provider&apos;s report of a second factor</span>
            <span className="block text-xs text-slate-700">Off by default. It is only as strong as your provider&apos;s settings, which we cannot check.</span>
          </span>
        </label>
        <label className="flex min-h-[44px] items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} disabled={!canManage} />
          <span>
            <span className="font-medium">Switch single sign-on on</span>
            <span className="block text-xs text-slate-700">People can use the sign-in button. Passwords still work until you enforce single sign-on below.</span>
          </span>
        </label>
        {!canManage && me.data ? <p className="text-sm text-slate-800">You can read this but not change it. Changing single sign-on needs the &quot;Manage single sign-on&quot; permission.</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryBtn} disabled={!canManage || save.isPending} onClick={onSave}>{save.isPending ? "Saving..." : "Save"}</button>
          {cfg.configured ? (
            <button type="button" className={dangerBtn} disabled={!canManage} onClick={() => setConfirming("remove")}>Remove configuration</button>
          ) : null}
        </div>
        {save.isSuccess ? <p role="status" className="text-sm text-settings-cyan-900">Saved.</p> : null}
        {save.error ? <ErrorNotice title="The configuration was not saved" error={save.error} /> : null}
        <ConfirmDialog
          open={confirming === "remove"}
          title="Remove the single sign-on configuration?"
          phrase={CONFIRM.ssoRemove}
          confirmLabel="Remove configuration"
          pending={remove.isPending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => remove.mutate(undefined, { onSettled: () => setConfirming(null) })}
        >
          <p>The saved identity provider details and client secret are deleted. People can no longer sign in through your provider. If password sign-in was switched off, ask support before removing.</p>
        </ConfirmDialog>
        {remove.error ? <ErrorNotice title="The configuration was not removed" error={remove.error} /> : null}
      </Section>

      <Section id="sso-test" title="Test sign-in">
        <p className="text-sm text-slate-800">
          Save the settings first, then sign in once through your provider with your own account. The test must pass before you can enforce single sign-on.
          After the test you come back to the Sign-in security page.
        </p>
        <button type="button" className={quietBtn} disabled={!cfg.configured || !canManage || verify.isPending} onClick={onVerify}>
          {verify.isPending ? "Opening..." : "Start test sign-in"}
        </button>
        {!cfg.configured ? <p className="text-xs text-slate-700">Available once the configuration is saved.</p> : null}
        {navError ? <p role="alert" className="text-sm text-security-rose-900">{navError}</p> : null}
        {verify.error ? <ErrorNotice title="The test sign-in could not start" error={verify.error} /> : null}
      </Section>

      <Section id="sso-enforce" title="Enforce single sign-on">
        <p className="text-sm text-slate-800">
          Enforcing switches off password sign-in for everyone in the organisation. Only an owner can do this, and only after a passing test sign-in.
        </p>
        {cfg.enforceSso ? (
          <>
            <p className="text-sm font-medium">Password sign-in is switched off for the organisation.</p>
            <button type="button" className={quietBtn} disabled={!canEnforce || enforce.isPending} onClick={() => enforce.mutate({ enforce: false })}>Allow password sign-in again</button>
          </>
        ) : (
          <>
            <button type="button" className={dangerBtn} disabled={!canEnforce || !canEnforceSso(cfg)} onClick={() => setConfirming("enforce")}>Enforce single sign-on</button>
            {!canEnforceSso(cfg) ? <p className="text-xs text-slate-700">Needs a saved configuration that is switched on, and a passing test sign-in.</p> : null}
          </>
        )}
        {!canEnforce && me.data ? <p className="text-xs text-slate-700">Only an owner can change this.</p> : null}
        <ConfirmDialog
          open={confirming === "enforce"}
          title="Switch off password sign-in for everyone?"
          phrase={CONFIRM.ssoEnforce}
          confirmLabel="Enforce single sign-on"
          pending={enforce.isPending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => enforce.mutate({ enforce: true }, { onSettled: () => setConfirming(null) })}
        >
          <p>Everyone must sign in through your identity provider. If your provider is unavailable, nobody can sign in with a password. Getting back in needs a logged request to support.</p>
        </ConfirmDialog>
        {enforce.error ? <ErrorNotice title="The setting was not changed" error={enforce.error} /> : null}
      </Section>
    </>
  );
}

export default function SsoPage() {
  const q = useSsoConfig();
  return (
    <PageFrame
      path="/settings/sso"
      title="Single sign-on"
      intro={
        <>
          <p>Let people sign in with your company identity provider (OpenID Connect) instead of a password.</p>
          <p className="mt-1">You save the provider details, run a test sign-in, and only then can an owner switch password sign-in off. The client secret is stored encrypted and is never shown again.</p>
        </>
      }
    >
      <QueryBoundary query={q} label="single sign-on settings" forbiddenWhat="single sign-on settings">
        {(cfg) => <SsoBody cfg={cfg} />}
      </QueryBoundary>
    </PageFrame>
  );
}
