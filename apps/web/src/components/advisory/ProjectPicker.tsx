"use client";

import { useEffect, useState } from "react";
import { useProjects } from "@/lib/projects-api";

/** Shared project selection for the readiness and advisory pages. Defaults to the first project. */
export function useProjectSelection() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState("");
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);
  return { projects, list, projectId, setProjectId };
}

export function ProjectPicker({
  list,
  value,
  onChange,
  id,
}: {
  list: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
  id: string;
}) {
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
        {list.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
