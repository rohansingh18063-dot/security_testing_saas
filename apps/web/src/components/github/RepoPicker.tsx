"use client";

import { useState } from "react";
import type { GithubRepoDto } from "@/lib/github-api";
import { filterRepos, parseRepoFullName } from "./helpers";

/** Rendering thousands of rows helps nobody; the filter narrows the list instead. */
const MAX_ROWS = 100;

/** Searchable single-choice list of repositories the installation can see. Text only. */
export function RepoPicker({
  repos,
  selectedId,
  onSelect,
}: {
  repos: readonly GithubRepoDto[];
  selectedId: string | null;
  onSelect: (repo: GithubRepoDto) => void;
}) {
  const [query, setQuery] = useState("");

  if (repos.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-700">
        This installation cannot see any repositories. On GitHub, open the app&apos;s settings for this account and
        give it access to at least one repository, then come back and reload this page.
      </p>
    );
  }

  const matches = filterRepos(repos, query);
  const shown = matches.slice(0, MAX_ROWS);

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="repo-filter" className="mb-1 block text-sm font-medium text-slate-800">
          Filter repositories
        </label>
        <input
          id="repo-filter"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          className="w-full max-w-md rounded-lg border border-projects-teal-200 bg-white px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-projects-teal-700"
        />
      </div>
      <p className="text-xs text-slate-600" aria-live="polite">
        {matches.length === repos.length
          ? `${repos.length} ${repos.length === 1 ? "repository" : "repositories"}`
          : `${matches.length} of ${repos.length} repositories match`}
        {matches.length > MAX_ROWS ? `. Showing the first ${MAX_ROWS}; type more to narrow the list.` : ""}
      </p>
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700">No repository matches that filter.</p>
      ) : (
        <fieldset>
          <legend className="sr-only">Repository</legend>
          <ul className="max-h-80 divide-y divide-projects-teal-100 overflow-y-auto rounded-xl border border-projects-teal-200 bg-white">
            {shown.map((repo) => {
              const parts = parseRepoFullName(repo.fullName);
              const checked = repo.id === selectedId;
              return (
                <li key={repo.id}>
                  <label
                    className={`flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 hover:bg-projects-teal-50 ${
                      checked ? "bg-projects-teal-50" : ""
                    }`}
                  >
                    <input
                      type="radio"
                      name="repo"
                      checked={checked}
                      onChange={() => onSelect(repo)}
                      className="h-4 w-4 accent-projects-teal-700"
                    />
                    <span className="min-w-0 flex-1 break-all text-sm">
                      {parts ? (
                        <>
                          <span className="text-slate-600">{parts.owner}/</span>
                          <span className="font-medium text-slate-900">{parts.repo}</span>
                        </>
                      ) : (
                        <span className="font-medium text-slate-900">{repo.fullName}</span>
                      )}
                    </span>
                    <span className="shrink-0 rounded-full border border-slate-300 bg-slate-50 px-2 text-xs text-slate-700">
                      {repo.private ? "Private" : "Public"}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
    </div>
  );
}
