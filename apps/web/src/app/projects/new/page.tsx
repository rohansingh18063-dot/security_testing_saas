"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/PageHeader";
import { TextField } from "@/components/auth/TextField";
import { ApiError } from "@/lib/api-client";
import { createProject, ProjectCreateRequestSchema, PROJECTS_QUERY_KEY } from "@/lib/projects-api";

interface FormErrors {
  name?: string;
  description?: string;
  form?: string;
}

export default function NewProjectPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedDesc = description.trim();
    const parsed = ProjectCreateRequestSchema.safeParse({
      name: name.trim(),
      description: trimmedDesc === "" ? undefined : trimmedDesc,
    });
    if (!parsed.success) {
      const next: FormErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] === "description" ? "description" : "name";
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const project = await createProject(parsed.data);
      await qc.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      router.push(`/projects/${project.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setErrors({ name: "You already have a project with this name" });
      } else if (err instanceof ApiError) {
        setErrors({ form: `${err.message}${err.requestId ? ` (request ID ${err.requestId})` : ""}` });
      } else {
        setErrors({ form: "Could not create the project. Please try again." });
      }
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        module="projects"
        title="New project"
        trail={[{ label: "Projects", href: "/projects" }, { label: "New project" }]}
      />
      <p className="max-w-xl text-sm text-slate-700">
        Pull code straight from a repository you have connected.{" "}
        <Link
          href="/projects/new/github"
          className="inline-flex min-h-[44px] items-center font-medium text-projects-teal-700 underline hover:text-projects-teal-900"
        >
          Import from GitHub
        </Link>
      </p>
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="max-w-xl space-y-4">
        <TextField
          label="Project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          hint="2 to 80 characters."
          required
          maxLength={80}
          autoComplete="off"
        />
        <div>
          <label htmlFor="project-description" className="mb-1 block text-sm font-medium text-slate-800">
            Description (optional)
          </label>
          <textarea
            id="project-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            maxLength={500}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={errors.description ? "project-description-err" : undefined}
            className="w-full rounded-lg border border-projects-teal-200 bg-white px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-projects-teal-700"
          />
          {errors.description ? (
            <p id="project-description-err" className="mt-1 text-sm text-security-rose-700">
              {errors.description}
            </p>
          ) : null}
        </div>
        {errors.form ? (
          <p role="alert" className="text-sm text-security-rose-700">
            {errors.form}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] rounded-lg bg-projects-teal-700 px-5 text-sm font-medium text-white hover:bg-projects-teal-900 focus:outline-none focus:ring-2 focus:ring-projects-teal-700 focus:ring-offset-2 disabled:opacity-60"
          >
            {busy ? "Creating..." : "Create project"}
          </button>
          <Link
            href="/projects"
            className="inline-flex min-h-[44px] items-center rounded-lg px-4 text-sm font-medium text-projects-teal-700 hover:bg-projects-teal-50"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
