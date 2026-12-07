"use client";

import Link from "next/link";
import { ErrorNotice } from "../projects/ErrorNotice";
import { useSecuritySecrets } from "@/lib/security-api";
import { summariseSecrets } from "./outcome-from-check";

/** Honest hub summary for Secrets: only counts the API returned; "assessed" means a real verdict. */
export function SecretsHubCard() {
  const q = useSecuritySecrets(null);

  return (
    <section aria-labelledby="hub-secrets-title" className="space-y-3 rounded-xl border border-security-rose-200 bg-white p-4">
      <h2 id="hub-secrets-title" className="font-heading text-lg font-semibold">
        Secrets
      </h2>
      {q.isPending ? (
        <div role="status" aria-label="Loading secrets summary" className="h-16 animate-pulse rounded-lg bg-security-rose-50" />
      ) : q.error ? (
        <ErrorNotice title="Could not load the secrets summary" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.projects.length === 0 ? (
        <p className="text-sm text-slate-700">No projects yet. Create a project and run an audit to check for secrets.</p>
      ) : (
        (() => {
          const s = summariseSecrets(q.data.projects);
          return (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Projects with a completed secrets check</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.assessedProjects}</dd>
                </div>
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Secrets found in assessed files</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.totalFindings}</dd>
                </div>
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Projects with no audit yet</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.projectsWithoutAudit}</dd>
                </div>
              </dl>
              <p className="text-xs text-slate-600">
                Counts cover the files we assessed only. Git history is not assessed for ZIP uploads.
              </p>
            </>
          );
        })()
      )}
      <Link
        href="/security/secrets"
        className="inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2"
      >
        Open Secrets
      </Link>
    </section>
  );
}
