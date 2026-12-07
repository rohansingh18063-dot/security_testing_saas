"use client";

import { useEffect } from "react";

/** Project select shared by both pages; defaults to the first project and recovers if the chosen one disappears. */
export function ProjectPicker({
  id,
  projects,
  value,
  onChange,
}: {
  id: string;
  projects: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  useEffect(() => {
    if (projects.length > 0 && !projects.some((p) => p.id === value)) onChange(projects[0]!.id);
  }, [projects, value, onChange]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        Project
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
