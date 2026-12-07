"use client";

// Small shared building blocks for the enterprise settings pages. Text only; every value is
// rendered as a React text node (never as HTML).
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { isAiDisabledError, isConfirmed, isFeatureOffError, isForbiddenError } from "@/lib/enterprise/logic";

export const inputCls =
  "min-h-[44px] w-full max-w-md rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-settings-cyan-700";
export const primaryBtn =
  "min-h-[44px] rounded-lg bg-settings-cyan-700 px-5 text-sm font-medium text-white hover:bg-settings-cyan-900 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 focus:ring-offset-2 disabled:opacity-60";
export const quietBtn =
  "min-h-[44px] rounded-lg border border-settings-cyan-700 bg-white px-4 text-sm font-medium text-settings-cyan-900 hover:bg-settings-cyan-50 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 disabled:opacity-60";
export const dangerBtn =
  "min-h-[44px] rounded-lg border border-security-rose-700 bg-security-rose-50 px-4 text-sm font-medium text-security-rose-900 hover:bg-security-rose-100 focus:outline-none focus:ring-2 focus:ring-security-rose-700 disabled:opacity-60";

/**
 * Links to the enterprise pages that have a backing API. There is deliberately no compliance entry:
 * /settings/compliance is not built (see app/settings/compliance/README.md).
 */
export const ENTERPRISE_LINKS: readonly { href: string; label: string }[] = [
  { href: "/settings/sso", label: "Single sign-on" },
  { href: "/settings/security", label: "Sign-in security" },
  { href: "/settings/roles", label: "Roles and members" },
  { href: "/settings/keys", label: "Keys and region" },
  { href: "/settings/billing", label: "Billing" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/monitoring", label: "Monitoring" },
  { href: "/settings/support-access", label: "Support access" },
  { href: "/settings/support-access/log", label: "Support access log" },
];

export function EnterpriseNav({ current }: { current: string }) {
  return (
    <nav aria-label="Organisation settings" className="flex flex-wrap gap-2">
      {ENTERPRISE_LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={l.href === current ? "page" : undefined}
          className={`min-h-[44px] rounded-full border px-4 py-2.5 text-sm ${
            l.href === current ? "border-settings-cyan-700 bg-settings-cyan-50 font-semibold text-settings-cyan-900" : "border-slate-300 bg-white text-slate-800 hover:bg-settings-cyan-50"
          }`}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

/** Every enterprise page: header, mandatory "What is this page?" box, section nav, content. */
export function PageFrame({ path, title, intro, children }: { path: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <PageHeader module="settings" title={title} trail={[{ label: "Settings", href: "/settings" }, { label: title }]} />
      <WhatIsThisPage>{intro}</WhatIsThisPage>
      <EnterpriseNav current={path} />
      {children}
    </div>
  );
}

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-xl border border-settings-cyan-200 bg-white p-4">
      <h2 id={id} className="font-heading text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children}
      {hint ? <p className="text-xs text-slate-700">{hint}</p> : null}
      {error ? <p role="alert" className="text-sm text-security-rose-900">{error}</p> : null}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return <div role="status" aria-label={label} className="h-24 animate-pulse rounded-xl bg-settings-cyan-50" />;
}

/** Honest empty state: says what is missing and what to do, never fills it with sample rows. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-800">{children}</p>;
}

/** Shown when a platform flag is off. Says the feature is off, not that anything is wrong. */
export function FlagOffNotice({ feature, children }: { feature: string; children?: ReactNode }) {
  return (
    <div role="status" className="space-y-1 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-sm text-findings-orange-900">
      <p className="font-semibold">{feature} is switched off</p>
      <p>
        A platform administrator has not turned this on. Nothing here is active, and no changes made elsewhere take
        effect until it is.
      </p>
      {children}
    </div>
  );
}

/** Shown when the signed-in person's role or permission does not allow this section (HTTP 403). */
export function NoAccessNotice({ what }: { what: string }) {
  return (
    <div role="status" className="space-y-1 rounded-xl border border-slate-300 bg-slate-50 p-4 text-sm text-slate-900">
      <p className="font-semibold">{`You do not have access to ${what}`}</p>
      <p>Ask an organisation owner if you need it. This is checked on the server, not only on this page.</p>
    </div>
  );
}

/**
 * Honest "not available" state for a control whose API does not exist yet. It names the gap so nobody thinks the
 * control is hidden or broken. Every use is also listed under "API gaps" in integration/7e-web-enterprise.md.
 */
export function UnavailableNotice({ feature, children }: { feature: string; children?: ReactNode }) {
  return (
    <div role="status" className="space-y-1 rounded-xl border border-dashed border-slate-400 bg-slate-50 p-4 text-sm text-slate-900">
      <p className="font-semibold">{`${feature} is not available yet`}</p>
      <p>The server does not offer this yet, so there is nothing to change here.</p>
      {children}
    </div>
  );
}

/**
 * Standard loading / error wrapper around a query result. 403 shows a no-access note (when `forbiddenWhat` is given);
 * 503 ai_disabled and 404 feature_disabled show a switched-off note (when `featureName` is given).
 */
export function QueryBoundary<T>({
  query,
  label,
  featureName,
  forbiddenWhat,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: T | undefined; refetch: () => unknown };
  label: string;
  featureName?: string;
  forbiddenWhat?: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Loading label={`Loading ${label}`} />;
  if (forbiddenWhat && isForbiddenError(query.error)) return <NoAccessNotice what={forbiddenWhat} />;
  if (featureName && (isAiDisabledError(query.error) || isFeatureOffError(query.error))) return <FlagOffNotice feature={featureName} />;
  if (query.error || query.data === undefined) return <ErrorNotice title={`Could not load ${label}`} error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children(query.data)}</>;
}

/**
 * Type-to-confirm dialog for dangerous actions. The confirm button stays disabled until the
 * exact phrase is typed. Renders nothing while closed.
 */
export function ConfirmDialog({
  open,
  title,
  phrase,
  confirmLabel,
  pending,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  phrase: string;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const uid = useId();
  if (!open) return null;
  const ok = isConfirmed(typed, phrase);
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby={`${uid}-title`} className="space-y-3 rounded-xl border border-security-rose-200 bg-security-rose-50 p-4 text-security-rose-900">
      <h3 id={`${uid}-title`} className="font-semibold">{title}</h3>
      <div className="text-sm">{children}</div>
      <div className="space-y-1">
        <label htmlFor={`${uid}-phrase`} className="block text-sm font-medium">
          To continue, type <code className="font-semibold">{phrase}</code>
        </label>
        <input id={`${uid}-phrase`} className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!ok || pending}
          onClick={() => {
            setTyped("");
            onConfirm();
          }}
          className={dangerBtn}
        >
          {pending ? "Working..." : confirmLabel}
        </button>
        <button
          type="button"
          onClick={() => {
            setTyped("");
            onCancel();
          }}
          className={quietBtn}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * Write-only secret input. It can never show a stored value: the only thing the server tells us
 * is whether one is set. The typed value lives in the parent's state and is cleared after a save.
 */
export function SecretField({
  id,
  label,
  isSet,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  isSet: boolean;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <Field id={id} label={label} error={error} hint={isSet ? "A secret is saved. It cannot be shown again. Leave this empty to keep it, or type a new one to replace it." : "Stored encrypted. It is never shown again after you save."}>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        className={inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
      />
      <p className="text-xs font-medium text-slate-800">{isSet ? "Status: secret saved" : "Status: no secret saved"}</p>
    </Field>
  );
}

/**
 * Shows a secret exactly once (webhook signing secret). The parent keeps it only in React state;
 * dismissing it removes it for good. Nothing is written to storage.
 */
export function OneTimeSecret({ secret, onDismiss, label = "signing secret" }: { secret: string; onDismiss: () => void; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-findings-orange-900">
      <p className="font-semibold">{`Copy this ${label} now. You will not see it again.`}</p>
      <code className="block break-all rounded-lg bg-white p-3 text-sm">{secret}</code>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={quietBtn}
          onClick={() => {
            // Clipboard can be blocked; the secret stays visible either way.
            void navigator.clipboard?.writeText(secret).then(() => setCopied(true), () => setCopied(false));
          }}
        >
          {copied ? "Copied" : "Copy secret"}
        </button>
        <button type="button" className={primaryBtn} onClick={onDismiss}>
          I have saved it
        </button>
      </div>
    </div>
  );
}

export function StatusText({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warn" | "bad" }) {
  const cls = { neutral: "bg-slate-100 text-slate-900", good: "bg-settings-cyan-50 text-settings-cyan-900", warn: "bg-findings-orange-50 text-findings-orange-900", bad: "bg-security-rose-50 text-security-rose-900" }[tone];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}

/** Only navigates to an https address the API returned (checkout, portal, IdP). Anything else is refused. */
export function navigateToHttps(url: string): boolean {
  try {
    if (new URL(url).protocol !== "https:") return false;
  } catch {
    return false;
  }
  window.location.assign(url);
  return true;
}
