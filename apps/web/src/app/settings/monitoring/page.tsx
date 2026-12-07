"use client";

import Link from "next/link";
import { useState } from "react";
import { MONITORING_PROFILES } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { ConfirmDialog, Empty, Field, PageFrame, QueryBoundary, Section, StatusText, dangerBtn, inputCls, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import { useCreateSchedule, useDeleteSchedule, useMonitoring, useMyPermissions, usePauseSchedule, useResumeSchedule, useUpdateSchedule } from "@/lib/enterprise/api";
import { CONFIRM, CRON_PRESETS, SKIP_REASON_TEXT, hasPermission, validateCron } from "@/lib/enterprise/logic";
import { useProjects } from "@/lib/projects-api";
import type { MonitoringOverviewDto, MonitoringProfile, MonitoringScheduleDto } from "@/lib/enterprise/types";

const PROFILE_LABEL: Record<MonitoringProfile, string> = { quick: "Quick", standard: "Standard", deep: "Deep" };

function Body({ data, isOwner }: { data: MonitoringOverviewDto; isOwner: boolean }) {
  const projects = useProjects();
  const create = useCreateSchedule();
  const update = useUpdateSchedule();
  const pause = usePauseSchedule();
  const resume = useResumeSchedule();
  const del = useDeleteSchedule();
  const [projectId, setProjectId] = useState("");
  const [cron, setCron] = useState(CRON_PRESETS[0]!.cron);
  const [profile, setProfile] = useState<MonitoringProfile>("standard");
  const [cronError, setCronError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MonitoringScheduleDto | null>(null);
  const names = new Map((projects.data?.projects ?? []).map((p) => [p.id, p.name]));
  const nameOf = (id: string) => names.get(id) ?? `Project ${id.slice(0, 8)}`;
  const scheduled = new Set(data.schedules.map((s) => s.projectId));
  const free = (projects.data?.projects ?? []).filter((p) => !scheduled.has(p.id));
  const { limits } = data;

  return (
    <>
      {!data.enabled ? (
        <div role="status" className="space-y-1 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-sm text-findings-orange-900">
          <p className="font-semibold">Monitoring is switched off</p>
          <p>A platform administrator has not turned monitoring on. Schedules are saved but nothing runs until it is.</p>
        </div>
      ) : null}
      <Section id="limits" title="Your limits">
        <p className="text-sm">{`Up to ${limits.maxSchedules} schedules, at least ${limits.minIntervalMin} minutes apart, ${limits.runsUsedThisMonth} of ${limits.runsPerMonth} scheduled runs used this month.`}</p>
        <p className="text-xs text-slate-700">Each run re-scans the latest code already stored for the project. It does not fetch new code. By creating a schedule you authorise these re-scans. All times are UTC.</p>
      </Section>

      <Section id="schedules" title="Schedules">
        {data.schedules.length === 0 ? <Empty>No re-scans are scheduled.</Empty> : (
          <ul className="space-y-3">
            {data.schedules.map((s) => (
              <li key={s.id} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{nameOf(s.projectId)}</span>
                  <StatusText tone={s.paused ? "neutral" : "good"}>{s.paused ? "Paused" : "Active"}</StatusText>
                  <StatusText>{PROFILE_LABEL[s.profile]}</StatusText>
                </div>
                <p className="text-xs text-slate-700">{`Schedule ${s.cron} | next run ${s.paused ? "none while paused" : formatDateTime(s.nextRunAt)} | last run ${s.lastRunAt ? formatDateTime(s.lastRunAt) : "never"}`}</p>
                {isOwner ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label htmlFor={`prof-${s.id}`} className="sr-only">{`Depth for ${nameOf(s.projectId)}`}</label>
                    <select id={`prof-${s.id}`} className={`${inputCls} max-w-[10rem]`} value={s.profile} disabled={update.isPending} onChange={(e) => update.mutate({ id: s.id, profile: e.target.value as MonitoringProfile })}>
                      {MONITORING_PROFILES.map((p) => <option key={p} value={p}>{PROFILE_LABEL[p]}</option>)}
                    </select>
                    <button type="button" className={quietBtn} disabled={pause.isPending || resume.isPending} onClick={() => (s.paused ? resume.mutate(s.id) : pause.mutate(s.id))}>{s.paused ? "Resume" : "Pause"}</button>
                    <button type="button" className={dangerBtn} onClick={() => setDeleting(s)}>Delete</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {!isOwner ? <p className="text-xs text-slate-700">Only people with the monitoring permission can change schedules because they use the organisation&apos;s run allowance.</p> : null}
        {update.error ? <ErrorNotice title="The schedule was not changed" error={update.error} /> : null}
        {pause.error ? <ErrorNotice title="The schedule was not paused" error={pause.error} /> : null}
        {resume.error ? <ErrorNotice title="The schedule was not resumed" error={resume.error} /> : null}
        {del.error ? <ErrorNotice title="The schedule was not deleted" error={del.error} /> : null}
        <ConfirmDialog
          open={deleting !== null}
          title="Delete this schedule?"
          phrase={CONFIRM.scheduleDelete}
          confirmLabel="Delete schedule"
          pending={del.isPending}
          onCancel={() => setDeleting(null)}
          onConfirm={() => deleting && del.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
        >
          <p>{`Re-scans of ${deleting ? nameOf(deleting.projectId) : "this project"} stop. Past runs stay in history.`}</p>
        </ConfirmDialog>
      </Section>

      {isOwner ? (
        <Section id="add-schedule" title="Add a schedule">
          {free.length === 0 ? <Empty>Every project already has a schedule, or there are no projects yet.</Empty> : (
            <>
              <Field id="mon-project" label="Project">
                <select id="mon-project" className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Choose a project</option>
                  {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <Field id="mon-cron" label="When (UTC)" error={cronError ?? undefined} hint="Five fields: minute hour day-of-month month day-of-week. Example: 0 3 * * 1 is Monday 03:00.">
                <input id="mon-cron" className={inputCls} value={cron} onChange={(e) => setCron(e.target.value)} spellCheck={false} autoComplete="off" />
              </Field>
              <div className="flex flex-wrap gap-2">
                {CRON_PRESETS.map((p) => <button key={p.cron} type="button" className={quietBtn} onClick={() => setCron(p.cron)}>{p.label}</button>)}
              </div>
              <Field id="mon-profile" label="Depth">
                <select id="mon-profile" className={inputCls} value={profile} onChange={(e) => setProfile(e.target.value as MonitoringProfile)}>
                  {MONITORING_PROFILES.map((p) => <option key={p} value={p}>{PROFILE_LABEL[p]}</option>)}
                </select>
              </Field>
              <button
                type="button"
                className={primaryBtn}
                disabled={!projectId || create.isPending}
                onClick={() => {
                  const err = validateCron(cron, limits.minIntervalMin);
                  setCronError(err);
                  if (!err) create.mutate({ projectId, cron: cron.trim(), profile }, { onSuccess: () => setProjectId("") });
                }}
              >
                {create.isPending ? "Adding..." : "Add schedule"}
              </button>
              {create.error ? <ErrorNotice title="The schedule was not added" error={create.error} /> : null}
            </>
          )}
        </Section>
      ) : null}

      <Section id="runs" title="Recent runs">
        {data.recentRuns.length === 0 ? <Empty>No scheduled runs yet.</Empty> : (
          <ul className="space-y-2">
            {data.recentRuns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                <StatusText tone={r.status === "failed" ? "bad" : r.status === "skipped" ? "warn" : "neutral"}>{r.status}</StatusText>
                <span>{nameOf(r.projectId)}</span>
                <span className="text-xs text-slate-700">{formatDateTime(r.slotAt)}</span>
                {r.skipReason ? <span className="text-xs text-findings-orange-900">{SKIP_REASON_TEXT[r.skipReason] ?? r.skipReason}</span> : null}
                {r.auditId ? <Link className="text-xs underline" href={`/audits/${r.auditId}`}>Open audit</Link> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

export default function MonitoringPage() {
  const q = useMonitoring();
  const me = useMyPermissions();
  return (
    <PageFrame
      path="/settings/monitoring"
      title="Monitoring"
      intro={
        <>
          <p>Re-scan a project on a schedule so you hear about new findings without starting an audit by hand.</p>
          <p className="mt-1">A scheduled run re-scans the latest stored code. It does not pick up changes you have not uploaded. Everyone can see schedules; only people with the monitoring permission can change them.</p>
        </>
      }
    >
      <QueryBoundary query={q} label="monitoring">{(d) => <Body data={d} isOwner={hasPermission(me.data?.permissions, "monitoring.manage")} />}</QueryBoundary>
    </PageFrame>
  );
}
