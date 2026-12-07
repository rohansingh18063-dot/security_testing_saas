"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { EmptyState } from "@/components/EmptyState";
import { PermissionBadge } from "@/components/github/PermissionBadge";
import { isGithubInstallUrl } from "@/components/github/helpers";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import {
  getInstallUrl,
  githubInstallationsKey,
  unlinkInstallation,
  useInstallations,
  type GithubInstallationDto,
} from "@/lib/github-api";
import { isFeatureOffApiError } from "@/lib/feature-off";
import { useMe } from "@/lib/session";

const LIME_BUTTON =
  "min-h-[44px] rounded-lg bg-integrations-lime-700 px-5 text-sm font-medium text-white hover:bg-integrations-lime-900 focus:outline-none focus:ring-2 focus:ring-integrations-lime-700 focus:ring-offset-2 disabled:opacity-60";

// Planned integrations from Doc 09 section 4.11. Cards carry no data of any kind.
const COMING_LATER = [
  { title: "Slack and email notifications", text: "Get told when an audit finishes or a serious issue is found." },
  { title: "API tokens", text: "Let your own scripts and pipelines talk to the platform." },
  { title: "Sentry and OpenTelemetry import", text: "Bring in runtime error and performance data to compare with what the audit found." },
] as const;

function InstallationRow({ inst, isOwner }: { inst: GithubInstallationDto; isOwner: boolean }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const unlink = useMutation({
    mutationFn: () => unlinkInstallation(inst.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubInstallationsKey }),
  });

  return (
    <li className="space-y-3 rounded-xl border border-integrations-lime-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {/* The account name comes from GitHub; React renders it as plain text. */}
          <p className="break-all font-semibold text-slate-900">{inst.accountLogin}</p>
          <p className="text-sm text-slate-700">
            {inst.accountType === "Organization" ? "Organization account" : "Personal account"}
            {" · "}
            {inst.repositorySelection === "all" ? "Access to all repositories" : "Access to selected repositories only"}
          </p>
          <p className="text-xs text-slate-600">Connected {formatDateTime(inst.createdAt)}</p>
        </div>
        <PermissionBadge permissions={inst.permissions} />
      </div>

      {isOwner ? (
        confirming ? (
          <div role="alert" className="space-y-2 rounded-lg border border-security-rose-200 bg-security-rose-50 p-3 text-security-rose-900">
            <p className="text-sm font-medium">Unlink {inst.accountLogin}?</p>
            <p className="text-sm">
              Projects from this account will no longer be able to sync. Existing snapshots and audit results stay. This
              removes the link here only; to remove the app&apos;s access completely, also uninstall it in your GitHub
              settings.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={unlink.isPending}
                onClick={() => unlink.mutate()}
                className="min-h-[44px] rounded-lg border border-security-rose-700 bg-white px-4 text-sm font-medium text-security-rose-900 hover:bg-security-rose-100 focus:outline-none focus:ring-2 focus:ring-security-rose-700 disabled:opacity-60"
              >
                {unlink.isPending ? "Unlinking..." : "Yes, unlink"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirming(false);
                  unlink.reset();
                }}
                className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-slate-800 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-500"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="min-h-[44px] rounded-lg border border-integrations-lime-700 px-4 text-sm font-medium text-integrations-lime-900 hover:bg-integrations-lime-50 focus:outline-none focus:ring-2 focus:ring-integrations-lime-700"
          >
            Unlink
          </button>
        )
      ) : (
        <p className="text-xs text-slate-600">Only an owner of your organization can unlink this account.</p>
      )}
      {unlink.isError ? <ErrorNotice title="Could not unlink this account" error={unlink.error} /> : null}
    </li>
  );
}

// Fixed texts for the API callback redirect (?github=linked | ?github=error&reason=<code>). The query string is only
// used as a lookup key; nothing from it is ever rendered.
const CALLBACK_REASONS: Record<string, string> = {
  forbidden: "Only an owner of your organization can connect GitHub.",
  invalid_state: "The connection link expired or was not started from this account. Please start again.",
  invalid_installation: "GitHub did not send a valid installation. Please start again.",
  not_found: "GitHub could not find that installation. Please start again.",
  conflict: "This GitHub installation is already connected to another organization.",
  proof_required: "GitHub did not confirm who you are, so the connection was not made. Please start again and allow the authorization step GitHub asks for.",
  proof_failed: "We could not confirm that your GitHub account has access to that installation, so it was not connected. Sign in to GitHub with the account that installed the app and start again.",
  github_error: "GitHub could not be reached just now. Please try again in a minute.",
};

function CallbackNotice() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const r = p.get("github");
      if (r === "linked") setMsg({ ok: true, text: "GitHub account connected." });
      else if (r === "error") {
        const key = p.get("reason") ?? "";
        setMsg({ ok: false, text: Object.prototype.hasOwnProperty.call(CALLBACK_REASONS, key) ? CALLBACK_REASONS[key]! : "GitHub could not be connected. Please try again." });
      }
    } catch {
      /* no notice */
    }
  }, []);
  if (!msg) return null;
  return (
    <p role={msg.ok ? "status" : "alert"} className="rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900">
      {msg.text}
    </p>
  );
}

function GithubCard() {
  const installs = useInstallations();
  const me = useMe();
  const isOwner = me.data?.role === "owner";

  const install = useMutation({
    mutationFn: async () => {
      const url = await getInstallUrl();
      // Only ever navigate to github.com; anything else is treated as a server fault.
      if (!isGithubInstallUrl(url)) throw new Error("untrusted install link");
      window.location.assign(url);
    },
  });

  return (
    <section aria-labelledby="github-title" className="space-y-4 rounded-xl border border-integrations-lime-200 bg-integrations-lime-50 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 id="github-title" className="text-lg font-semibold text-integrations-lime-900">
            GitHub
          </h2>
          <p className="text-sm text-integrations-lime-900">
            Install our GitHub App to audit a repository without uploading a ZIP. We ask for read access to code only, and
            you choose which repositories we can see. We never see your GitHub password.
          </p>
        </div>
        <button type="button" onClick={() => install.mutate()} disabled={install.isPending} className={LIME_BUTTON}>
          {install.isPending ? "Opening GitHub..." : installs.data && installs.data.length > 0 ? "Add another account" : "Install the GitHub App"}
        </button>
      </div>
      <CallbackNotice />
      {install.isError ? <ErrorNotice title="Could not start the GitHub install" error={install.error} /> : null}

      {installs.isPending ? (
        <p className="text-sm text-slate-700" role="status">
          Loading connected accounts...
        </p>
      ) : isFeatureOffApiError(installs.error) ? (
        <EmptyState title="GitHub is not set up on this server" description="The server operator has not configured the GitHub App, so GitHub features are switched off. Upload a ZIP instead." />
      ) : installs.isError ? (
        <ErrorNotice title="Could not load your GitHub accounts" error={installs.error} onRetry={() => void installs.refetch()} />
      ) : installs.data.length === 0 ? (
        <EmptyState
          title="GitHub is not connected"
          description="No GitHub account is linked to your organization yet. Install the app above, pick the repositories you want to audit, and the account will appear here when you come back."
        />
      ) : (
        <ul className="space-y-3">
          {installs.data.map((inst) => (
            <InstallationRow key={inst.id} inst={inst} isOwner={isOwner} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function IntegrationsPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="integrations" />
      <WhatIsThisPage>
        <p>
          Integrations connect the platform to other services. Right now that means GitHub: once you install the app, you
          can create projects straight from a repository. Each connection shows how much access it was given, in plain
          words, and you can unlink it at any time.
        </p>
      </WhatIsThisPage>

      <GithubCard />

      <section aria-labelledby="later-title" className="space-y-3">
        <h2 id="later-title" className="text-lg font-semibold">
          Coming later
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {COMING_LATER.map((c) => (
            <li key={c.title} className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="font-semibold text-slate-900">{c.title}</p>
              <p className="text-sm text-slate-700">{c.text}</p>
              <span className="inline-block rounded-full border border-slate-300 bg-white px-2 text-xs text-slate-700">
                Coming later
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
