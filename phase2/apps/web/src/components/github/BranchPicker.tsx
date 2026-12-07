"use client";

import type { GithubBranchDto } from "@/lib/github-api";
import { shortSha } from "./helpers";

/** Single-choice list of branches. Branch names come from the repository and are rendered as text. */
export function BranchPicker({
  branches,
  selected,
  defaultBranch,
  onSelect,
}: {
  branches: readonly GithubBranchDto[];
  selected: string | null;
  defaultBranch: string;
  onSelect: (name: string) => void;
}) {
  if (branches.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-700">
        This repository has no branches yet, so there is nothing to audit. Push a first commit on GitHub and reload this page.
      </p>
    );
  }
  return (
    <fieldset>
      <legend className="sr-only">Branch</legend>
      <ul className="max-h-72 divide-y divide-projects-teal-100 overflow-y-auto rounded-xl border border-projects-teal-200 bg-white">
        {branches.map((b) => {
          const checked = b.name === selected;
          return (
            <li key={b.name}>
              <label
                className={`flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 hover:bg-projects-teal-50 ${
                  checked ? "bg-projects-teal-50" : ""
                }`}
              >
                <input
                  type="radio"
                  name="branch"
                  checked={checked}
                  onChange={() => onSelect(b.name)}
                  className="h-4 w-4 accent-projects-teal-700"
                />
                <span className="min-w-0 flex-1 break-all text-sm font-medium text-slate-900">{b.name}</span>
                {b.name === defaultBranch ? (
                  <span className="shrink-0 rounded-full border border-projects-teal-200 bg-projects-teal-100 px-2 text-xs text-projects-teal-900">
                    Default
                  </span>
                ) : null}
                <code className="shrink-0 text-xs text-slate-600" title="Latest commit on this branch">
                  {shortSha(b.sha)}
                </code>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
