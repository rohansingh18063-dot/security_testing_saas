"use client";

import { useState } from "react";
import { BYOK_PROVIDERS } from "@audit/shared";
import type { ByokKeyDto, EncryptionStatusDto, LlmEndpointDto, ResidencyDto } from "@/lib/enterprise/types";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { ConfirmDialog, Empty, Field, PageFrame, QueryBoundary, SecretField, Section, StatusText, UnavailableNotice, dangerBtn, inputCls, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import {
  useByokKeys,
  useDisableLlmEndpoint,
  useEncryption,
  useLlmEndpoints,
  useResidency,
  useRevokeByokKey,
  useSaveResidency,
  useSetByokKey,
  useSetLlmEndpoint,
} from "@/lib/enterprise/api";
import { CONFIRM, validateByokDraft, validateEndpointDraft } from "@/lib/enterprise/logic";

function EncryptionSection({ s }: { s: EncryptionStatusDto }) {
  return (
    <>
      <ul className="space-y-1 text-sm">
        <li>Key state: <StatusText>{s.keyState === "none" ? "No key yet (created when you first store an encrypted value)" : s.keyState === "active" ? "Active" : "Destroyed"}</StatusText></li>
        {s.activeKeyVersion !== null ? <li>Current key version: {s.activeKeyVersion}{s.activeSince ? `, since ${formatDateTime(s.activeSince)}` : ""}</li> : null}
        <li>Older key versions kept so existing data can be read: {s.olderVersionsRetained}</li>
        <li>Key provider: <StatusText tone={s.kekProvider === "local-dev" ? "warn" : "good"}>{s.kekProvider === "local-dev" ? "Development only" : "Cloud key service"}</StatusText></li>
      </ul>
      <p className="text-sm text-slate-800">{s.note}</p>
      <UnavailableNotice feature="Rotating or destroying your key from this page">
        <p>The server rotates keys in the background and has no action for it here. Ask support if you need a rotation or key destruction.</p>
      </UnavailableNotice>
    </>
  );
}

function ByokSection({ keys }: { keys: ByokKeyDto[] }) {
  const set = useSetByokKey();
  const revoke = useRevokeByokKey();
  const [ref, setRef] = useState("");
  const [provider, setProvider] = useState<(typeof BYOK_PROVIDERS)[number]>("anthropic");
  const [secret, setSecret] = useState("");
  const [errors, setErrors] = useState<{ ref?: string; secret?: string }>({});
  const [revoking, setRevoking] = useState<ByokKeyDto | null>(null);

  const onSave = () => {
    const errs = validateByokDraft({ ref, secret });
    setErrors(errs);
    if (errs.ref || errs.secret) return;
    // The key is cleared and dropped from the request cache whether or not the save worked.
    set.mutate({ ref: ref.trim(), provider, secret }, { onSettled: () => { setSecret(""); set.reset(); } });
  };

  return (
    <>
      <p className="text-sm text-slate-800">Use your own AI provider account. The key is stored encrypted, only the name below is shown afterwards, and not even a part of the key is displayed.</p>
      {keys.length === 0 ? (
        <Empty>No keys saved.</Empty>
      ) : (
        <ul className="space-y-2">
          {keys.map((k) => (
            <li key={k.ref} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm">
              <span className="font-medium break-all">{k.ref}</span>
              <StatusText>{k.provider === "anthropic" ? "Anthropic" : "OpenAI-compatible"}</StatusText>
              <StatusText tone={k.status === "active" ? "good" : "neutral"}>{k.status === "active" ? "Active" : "Revoked"}</StatusText>
              <span className="text-xs text-slate-700">{`Saved ${formatDateTime(k.createdAt)}${k.rotatedAt ? `, replaced ${formatDateTime(k.rotatedAt)}` : ""}`}</span>
              {k.status === "active" ? <button type="button" className={dangerBtn} onClick={() => setRevoking(k)}>Revoke</button> : null}
            </li>
          ))}
        </ul>
      )}
      <Field id="byok-ref" label="Key name" error={errors.ref} hint="Saving a name that already exists replaces that key.">
        <input id="byok-ref" className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="ref:acme/anthropic-key" autoComplete="off" />
      </Field>
      <Field id="byok-provider" label="Provider">
        <select id="byok-provider" className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value as (typeof BYOK_PROVIDERS)[number])}>
          <option value="anthropic">Anthropic</option>
          <option value="openai_compatible">OpenAI-compatible</option>
        </select>
      </Field>
      <SecretField id="byok-secret" label="API key" isSet={false} value={secret} onChange={setSecret} error={errors.secret} />
      <button type="button" className={primaryBtn} disabled={set.isPending} onClick={onSave}>{set.isPending ? "Saving..." : "Save key"}</button>
      {set.isSuccess ? <p role="status" className="text-sm text-settings-cyan-900">Key saved.</p> : null}
      {set.error ? <ErrorNotice title="The key was not saved" error={set.error} /> : null}
      {revoke.error ? <ErrorNotice title="The key was not revoked" error={revoke.error} /> : null}
      <ConfirmDialog
        open={revoking !== null}
        title="Revoke this key?"
        phrase={CONFIRM.byokRevoke}
        confirmLabel="Revoke key"
        pending={revoke.isPending}
        onCancel={() => setRevoking(null)}
        onConfirm={() => revoking && revoke.mutate({ ref: revoking.ref }, { onSettled: () => setRevoking(null) })}
      >
        <p>{`AI features that use ${revoking?.ref ?? "this key"} stop working until you save a new key under that name.`}</p>
      </ConfirmDialog>
    </>
  );
}

function EndpointsSection({ endpoints, keys }: { endpoints: LlmEndpointDto[]; keys: ByokKeyDto[] }) {
  const set = useSetLlmEndpoint();
  const disable = useDisableLlmEndpoint();
  const [f, setF] = useState({ name: "", baseUrl: "", model: "", apiKeyRef: "" });
  const [errors, setErrors] = useState<{ name?: string; baseUrl?: string; model?: string }>({});
  const active = keys.filter((k) => k.status === "active");

  const onSave = () => {
    const errs = validateEndpointDraft(f);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    set.mutate({ name: f.name.trim(), baseUrl: f.baseUrl.trim(), model: f.model.trim(), apiKeyRef: f.apiKeyRef || null });
  };

  return (
    <>
      <p className="text-sm text-slate-800">
        Register a language model server you run yourself. The address is checked when saved and again before every use. Saved endpoints are not used for AI
        requests yet.
      </p>
      {endpoints.length === 0 ? (
        <Empty>No endpoints saved.</Empty>
      ) : (
        <ul className="space-y-2">
          {endpoints.map((e) => (
            <li key={e.name} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{e.name}</span>
                <StatusText tone={e.status === "active" ? "good" : "neutral"}>{e.status === "active" ? "Active" : "Disabled"}</StatusText>
                {e.networkPolicy === "operator_allowlisted" ? <StatusText tone="warn">Private address approved by the platform operator</StatusText> : null}
              </div>
              <p className="break-all text-xs text-slate-700">{`${e.baseUrl} | model ${e.model} | key ${e.apiKeyRef ?? "none"} | checked ${formatDateTime(e.validatedAt)}`}</p>
              {e.status === "active" ? <button type="button" className={quietBtn} disabled={disable.isPending} onClick={() => disable.mutate({ name: e.name })}>Disable</button> : null}
            </li>
          ))}
        </ul>
      )}
      <Field id="ep-name" label="Name" error={errors.name}><input id="ep-name" className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" /></Field>
      <Field id="ep-url" label="Address" error={errors.baseUrl} hint="https only. No username, password, query or fragment.">
        <input id="ep-url" className={inputCls} value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} placeholder="https://llm.example.com/v1" autoComplete="off" />
      </Field>
      <Field id="ep-model" label="Model name" error={errors.model}><input id="ep-model" className={inputCls} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} autoComplete="off" /></Field>
      <Field id="ep-key" label="Key name (optional)" hint="Pick a saved key above if the server needs one.">
        <select id="ep-key" className={inputCls} value={f.apiKeyRef} onChange={(e) => setF({ ...f, apiKeyRef: e.target.value })}>
          <option value="">No key</option>
          {active.map((k) => <option key={k.ref} value={k.ref}>{k.ref}</option>)}
        </select>
      </Field>
      <button type="button" className={primaryBtn} disabled={set.isPending} onClick={onSave}>{set.isPending ? "Saving..." : "Save endpoint"}</button>
      {set.error ? <ErrorNotice title="The endpoint was not saved" error={set.error} /> : null}
      {disable.error ? <ErrorNotice title="The endpoint was not disabled" error={disable.error} /> : null}
    </>
  );
}

function ResidencySection({ r }: { r: ResidencyDto }) {
  const save = useSaveResidency();
  const [region, setRegion] = useState(r.region);
  const [confirming, setConfirming] = useState(false);
  const locked = r.lockedAt !== null;
  const options = r.enabledRegions.includes(r.region) ? r.enabledRegions : [r.region, ...r.enabledRegions];
  return (
    <>
      <ul className="space-y-1 text-sm">
        <li>Your region: <span className="font-medium">{r.region}</span> {r.source === "default" ? "(the platform default, not chosen yet)" : "(chosen)"}</li>
        <li>This deployment serves: {r.deploymentRegion}</li>
        {locked ? <li>Locked since {formatDateTime(r.lockedAt!)} because data is stored. Contact support to move it.</li> : null}
      </ul>
      {r.enforcement === "recorded_only" ? (
        <p role="note" className="rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-3 text-sm text-findings-orange-900">
          The region is recorded only. Nothing yet stops data from being handled in another region, so do not rely on this as a promise that data stays here.
        </p>
      ) : (
        <p className="text-sm">Requests for an organisation served in another region are refused by this deployment.</p>
      )}
      <Field id="region" label="Region">
        <select id="region" className={`${inputCls} max-w-[14rem]`} value={region} disabled={locked || options.length < 2} onChange={(e) => setRegion(e.target.value)}>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </Field>
      {!locked && options.length < 2 ? <p className="text-xs text-slate-700">Only one region is available on this deployment.</p> : null}
      <button type="button" className={dangerBtn} disabled={locked || region === r.region || save.isPending} onClick={() => setConfirming(true)}>Change region</button>
      {save.error ? <ErrorNotice title="The region was not changed" error={save.error} /> : null}
      <ConfirmDialog
        open={confirming}
        title="Change the data region?"
        phrase={CONFIRM.residency}
        confirmLabel="Change region"
        pending={save.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => save.mutate({ region }, { onSettled: () => setConfirming(false) })}
      >
        <p>It can no longer be changed from the app once the first data is stored. Only an owner can change it.</p>
      </ConfirmDialog>
    </>
  );
}

function EndpointsLoader() {
  const keys = useByokKeys();
  const endpoints = useLlmEndpoints();
  return (
    <>
      <Section id="byok" title="Your own AI provider keys">
        <QueryBoundary query={keys} label="keys" featureName="AI features" forbiddenWhat="keys">{(k) => <ByokSection keys={k} />}</QueryBoundary>
      </Section>
      <Section id="endpoints" title="Your own language model server">
        <QueryBoundary query={endpoints} label="endpoints" featureName="AI features" forbiddenWhat="endpoints">
          {(e) => <EndpointsSection endpoints={e} keys={keys.data ?? []} />}
        </QueryBoundary>
      </Section>
    </>
  );
}

export default function KeysPage() {
  const enc = useEncryption();
  const res = useResidency();
  return (
    <PageFrame
      path="/settings/keys"
      title="Keys and region"
      intro={
        <>
          <p>Where your data is handled and how it is encrypted. Owners can also add their own AI provider key or language model server.</p>
          <p className="mt-1">Keys and secrets are write-only: after you save one it is never shown again.</p>
        </>
      }
    >
      <Section id="encryption" title="Encryption">
        <QueryBoundary query={enc} label="encryption status" forbiddenWhat="encryption status">{(s) => <EncryptionSection s={s} />}</QueryBoundary>
      </Section>
      <EndpointsLoader />
      <Section id="residency" title="Data region">
        <QueryBoundary query={res} label="the data region">{(r) => <ResidencySection r={r} />}</QueryBoundary>
      </Section>
    </PageFrame>
  );
}
