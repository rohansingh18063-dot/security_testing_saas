"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { ProjectDto } from "@audit/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { BranchPicker } from "@/components/github/BranchPicker";
import { PermissionBadge } from "@/components/github/PermissionBadge";
import { RepoPicker } from "@/components/github/RepoPicker";
import { commitSubject, shortSha } from "@/components/github/helpers";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import {
  createProjectFromGithub,
  syncProject,
  useBranches,
  useCommits,
  useInstallations,
  useRepos,
  type GithubRepoDto,
} from "@/lib/github-api";
import { isFeatureOffApiError } from "@/lib/feature-off";
import { PROJECTS_QUERY_KEY } from "@/lib/projects-api";

const STEPS = ["Account", "Repository", "Branch", "Pin a commit"] as const;

function StepHeading({ n, children }: { n: number; children: string }) {
  return (
    <h2 className="flex items-center gap-2 text-lg font-semibold text-projects-teal-900">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 items-center justify-center rounded-full bg-projects-teal-100 text-sm text-projects-teal-900"
      >
        {n}
      </span>
      <span>
        <span className="sr-only">Step {n} of {STEPS.length}: </span>
        {children}
      </span>
    </h2>
  );
}

export default function NewProjectFromGithubPage() {
  const router = useRouter();
  const qc = useQueryClient();

  const [installationId, setInstallationId] = useState<string | null>(null);
  const [repo, setRepo] = useState<GithubRepoDto | null>(null);
  const [branch, setBranch] = useState<string | null>(null);

  // Submit state. `created` is kept so a failed pin can be retried without making a second project.
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ProjectDto | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);

  const installs = useInstallations();
  const repos = useRepos(installationId);
  const branches = useBranches(installationId, repo?.id ?? null);
  const commits = useCommits(installationId, repo?.id ?? null, branch);

  // One connected account needs no choosing.
  useEffect(() => {
    if (installationId === null && installs.data?.length === 1) setInstallationId(installs.data[0]!.id);
  }, [installs.data, installationId]);

  const selectedInstall = installs.data?.find((i) => i.id === installationId) ?? null;
  // Commit order is assumed newest first (GitHub's default); element 0 is the latest.
  const latest = commits.data?.[0] ?? null;

  async function onCreate() {
    if (!installationId || !repo || !branch || !latest) return;
    setBusy(true);
    setSubmitError(null);
    try {
      const project =
        created ?? (await createProjectFromGithub({ installationId, repoId: repo.id, branch }));
      setCreated(project);
      await qc.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      // Pin exactly the commit the user was shown, not whatever is newest a moment later.
      await syncProject(project.id, { branch, commitSha: latest.sha });
      router.push(`/projects/${project.id}`);
    } catch (err) {
      setSubmitError(err);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        module="projects"
        title="New project from GitHub"
        trail={[
          { label: "Projects", href: "/projects" },
          { label: "New project", href: "/projects/new" },
          { label: "From GitHub" },
        ]}
      />
      <WhatIsThisPage>
        <p>
          Pick a repository and branch and we will create a project from it. We pin the project to one exact commit, shown
          as a short code like <code>1a2b3c4</code>, so every audit reads the same code even if people keep pushing to the
          branch. We only read code; nothing is changed in your repository.
        </p>
      </WhatIsThisPage>

      {/* Step 1: account */}
      <section className="space-y-3" aria-live="polite">
        <StepHeading n={1}>Choose a GitHub account</StepHeading>
        {installs.isPending ? (
          <p className="text-sm text-slate-700">Loading connected accounts...</p>
        ) : isFeatureOffApiError(installs.error) ? (
          <p role="status" className="text-sm text-slate-800">GitHub is not set up on this server. The server operator has not configured the GitHub App, so GitHub features are switched off. Upload a ZIP instead.</p>
        ) : installs.isError ? (
          <ErrorNotice title="Could not load your GitHub accounts" error={installs.error} onRetry={() => void installs.refetch()} />
        ) : installs.data.length === 0 ? (
          <EmptyState
            title="GitHub is not connected"
            description="Install the GitHub App first. It only takes a minute and you choose which repositories we can see."
            action={
              <Link
                href="/integrations"
                className="inline-flex min-h-[44px] items-center rounded-lg bg-integrations-lime-700 px-5 text-sm font-medium text-white hover:bg-integrations-lime-900"
              >
                Go to Integrations
              </Link>
            }
          />
        ) : (
          <fieldset>
            <legend className="sr-only">GitHub account</legend>
            <ul className="space-y-2">
              {installs.data.map((inst) => (
                <li key={inst.id}>
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 hover:bg-projects-teal-50 ${
                      inst.id === installationId ? "border-projects-teal-700 bg-projects-teal-50" : "border-projects-teal-200 bg-white"
                    }`}
                  >
                    <input
                      type="radio"
                      name="installation"
                      checked={inst.id === installationId}
                      onChange={() => {
                        setInstallationId(inst.id);
                        setRepo(null);
                        setBranch(null);
                      }}
                      className="mt-1 h-4 w-4 accent-projects-teal-700"
                    />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block break-all font-medium text-slate-900">{inst.accountLogin}</span>
                      <PermissionBadge permissions={inst.permissions} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
      </section>

      {/* Step 2: repository */}
      {selectedInstall ? (
        <section className="space-y-3" aria-live="polite">
          <StepHeading n={2}>Choose a repository</StepHeading>
          {repos.isPending ? (
            <p className="text-sm text-slate-700">Loading repositories...</p>
          ) : repos.isError ? (
            <ErrorNotice title="GitHub did not return the repositories" error={repos.error} onRetry={() => void repos.refetch()} />
          ) : (
            <RepoPicker
              repos={repos.data}
              selectedId={repo?.id ?? null}
              onSelect={(r) => {
                setRepo(r);
                setBranch(r.defaultBranch); // preselect the default branch; the user can change it
                setCreated(null);
                setSubmitError(null);
              }}
            />
          )}
        </section>
      ) : null}

      {/* Step 3: branch */}
      {repo ? (
        <section className="space-y-3" aria-live="polite">
          <StepHeading n={3}>Choose a branch</StepHeading>
          {branches.isPending ? (
            <p className="text-sm text-slate-700">Loading branches...</p>
          ) : branches.isError ? (
            <ErrorNotice title="GitHub did not return the branches" error={branches.error} onRetry={() => void branches.refetch()} />
          ) : (
            <BranchPicker
              branches={branches.data}
              selected={branch}
              defaultBranch={repo.defaultBranch}
              onSelect={(name) => {
                setBranch(name);
                setCreated(null);
                setSubmitError(null);
              }}
            />
          )}
        </section>
      ) : null}

      {/* Step 4: pin */}
      {repo && branch ? (
        <section className="space-y-3" aria-live="polite">
          <StepHeading n={4}>Pin to the latest commit</StepHeading>
          {commits.isPending ? (
            <p className="text-sm text-slate-700">Looking up the latest commit...</p>
          ) : commits.isError ? (
            <ErrorNotice title="GitHub did not return the commits" error={commits.error} onRetry={() => void commits.refetch()} />
          ) : !latest ? (
            <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-700">
              Branch <strong>{branch}</strong> has no commits, so there is nothing to pin. Choose another branch.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1 rounded-xl border border-projects-teal-200 bg-projects-teal-50 p-4 text-projects-teal-900">
                <p className="text-sm">
                  The project will be pinned to commit <code className="font-semibold">{shortSha(latest.sha)}</code> on{" "}
                  <strong className="break-all">{branch}</strong> of <strong className="break-all">{repo.fullName}</strong>.
                </p>
                {/* Commit messages are repository text: rendered as plain text, first line only. */}
                <p className="break-words text-sm">{commitSubject(latest.message) || "(no commit message)"}</p>
                <p className="text-xs">Authored {formatDateTime(latest.authoredAt)}</p>
              </div>

              {submitError ? (
                <ErrorNotice
                  title={created ? "The project was created but pinning the commit failed" : "Could not create the project"}
                  error={submitError}
                />
              ) : null}
              {created && submitError ? (
                <p className="text-sm text-slate-700">
                  You can try again below, or <Link className="font-medium text-projects-teal-700 underline" href={`/projects/${created.id}`}>open the project</Link> and
                  use Sync there.
                </p>
              ) : null}

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onCreate()}
                  className="min-h-[44px] rounded-lg bg-projects-teal-700 px-5 text-sm font-medium text-white hover:bg-projects-teal-900 focus:outline-none focus:ring-2 focus:ring-projects-teal-700 focus:ring-offset-2 disabled:opacity-60"
                >
                  {busy ? "Creating..." : created ? "Try pinning again" : "Create project from this commit"}
                </button>
                <Link
                  href="/projects/new"
                  className="inline-flex min-h-[44px] items-center rounded-lg px-4 text-sm font-medium text-projects-teal-700 hover:bg-projects-teal-50"
                >
                  Cancel
                </Link>
              </div>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
