"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { ConfirmDialog, Empty, Field, OneTimeSecret, PageFrame, QueryBoundary, Section, StatusText, UnavailableNotice, dangerBtn, inputCls, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import {
  useCreateDestination,
  useDeleteDestination,
  useDeliveries,
  useDestinations,
  useMyPermissions,
  useRotateDestinationSecret,
  useTestDestination,
  useUpdateDestination,
} from "@/lib/enterprise/api";
import { CONFIRM, DELIVERY_ERROR_TEXT, DISABLED_REASON_TEXT, EVENT_LABEL, SUBSCRIBABLE_EVENTS, hasPermission, validateDestinationDraft } from "@/lib/enterprise/logic";
import type { NotificationDeliveryDto, NotificationDestinationDto, NotificationEventKind } from "@/lib/enterprise/types";

function Destinations({ list, isOwner }: { list: NotificationDestinationDto[]; isOwner: boolean }) {
  const update = useUpdateDestination();
  const del = useDeleteDestination();
  const test = useTestDestination();
  const rotate = useRotateDestinationSecret();
  const [deleting, setDeleting] = useState<NotificationDestinationDto | null>(null);
  const [rotating, setRotating] = useState<NotificationDestinationDto | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);

  return (
    <Section id="destinations" title="Destinations">
      {secret ? <OneTimeSecret secret={secret} onDismiss={() => setSecret(null)} /> : null}
      {list.length === 0 ? <Empty>No destinations yet.</Empty> : (
        <ul className="space-y-3">
          {list.map((d) => (
            <li key={d.id} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.label}</span>
                <StatusText>{d.kind === "webhook" ? "Webhook" : "Email"}</StatusText>
                <StatusText tone={d.enabled ? "good" : "neutral"}>{d.enabled ? "On" : "Off"}</StatusText>
              </div>
              <p className="break-all text-xs text-slate-700">{d.kind === "webhook" ? `Sends to ${d.urlHost ?? "unknown host"} (only the host is shown)` : d.emailAddress}</p>
              <p className="text-xs text-slate-700">{`Events: ${d.eventKinds.map((k) => EVENT_LABEL[k] ?? k).join(", ")}`}</p>
              {!d.enabled && d.disabledReason ? <p className="text-xs text-findings-orange-900">{DISABLED_REASON_TEXT[d.disabledReason] ?? "Turned off"}</p> : null}
              {d.kind === "email" && !d.verifiedAt ? <p className="text-xs text-findings-orange-900">This email address is not verified, so nothing is sent to it.</p> : null}
              {d.consecutiveFailures > 0 ? <p className="text-xs text-slate-700">{`Failed deliveries in a row: ${d.consecutiveFailures}`}</p> : null}
              {isOwner ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" className={quietBtn} disabled={update.isPending} onClick={() => update.mutate({ id: d.id, enabled: !d.enabled })}>{d.enabled ? "Turn off" : "Turn on"}</button>
                  <button type="button" className={quietBtn} disabled={!d.enabled || test.isPending} onClick={() => test.mutate(d.id, { onSuccess: () => setTested(d.id) })}>Send test</button>
                  {d.kind === "webhook" ? <button type="button" className={quietBtn} onClick={() => setRotating(d)}>New signing secret</button> : null}
                  <button type="button" className={dangerBtn} onClick={() => setDeleting(d)}>Delete</button>
                </div>
              ) : null}
              {tested === d.id ? <p role="status" className="text-xs text-settings-cyan-900">Test message queued. Check the delivery log below.</p> : null}
            </li>
          ))}
        </ul>
      )}
      {!isOwner ? <p className="text-xs text-slate-700">Only people with the notifications permission can change destinations.</p> : null}
      {update.error ? <ErrorNotice title="The destination was not changed" error={update.error} /> : null}
      {del.error ? <ErrorNotice title="The destination was not deleted" error={del.error} /> : null}
      {test.error ? <ErrorNotice title="The test could not be sent" error={test.error} /> : null}
      {rotate.error ? <ErrorNotice title="The secret was not replaced" error={rotate.error} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete "${deleting?.label ?? ""}"?`}
        phrase={CONFIRM.destinationDelete}
        confirmLabel="Delete destination"
        pending={del.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && del.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
      >
        <p>Nothing more is sent to it. Delivery history is kept.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={rotating !== null}
        title="Create a new signing secret?"
        phrase={CONFIRM.secretRotate}
        confirmLabel="Create new secret"
        pending={rotate.isPending}
        onCancel={() => setRotating(null)}
        onConfirm={() =>
          rotating &&
          rotate.mutate(rotating.id, {
            onSuccess: (r) => {
              setSecret(r.signingSecret);
              rotate.reset();
            },
            onSettled: () => setRotating(null),
          })
        }
      >
        <p>The old secret stops working at once. Update your receiver with the new one, which is shown once.</p>
      </ConfirmDialog>
    </Section>
  );
}

function AddDestination() {
  const create = useCreateDestination();
  const [kind, setKind] = useState<"webhook" | "email">("webhook");
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [events, setEvents] = useState<NotificationEventKind[]>(["audit.finished"]);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  const submit = () => {
    const err = validateDestinationDraft({ kind, label, target, eventKinds: events });
    setError(err);
    if (err) return;
    const body = kind === "webhook"
      ? ({ kind, label: label.trim(), url: target.trim(), eventKinds: events } as const)
      : ({ kind, label: label.trim(), emailAddress: target.trim(), eventKinds: events } as const);
    create.mutate(body, {
      onSuccess: (r) => {
        // The signing secret is in this response only. Keep it in state, drop it from the request cache.
        setSecret(r.signingSecret);
        create.reset();
        setLabel("");
        setTarget("");
      },
    });
  };

  return (
    <Section id="add-destination" title="Add a destination">
      {secret ? <OneTimeSecret secret={secret} onDismiss={() => setSecret(null)} /> : null}
      <Field id="dest-kind" label="Type">
        <select id="dest-kind" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as "webhook" | "email")}>
          <option value="webhook">Webhook (we post a signed message to your address)</option>
          <option value="email">Email</option>
        </select>
      </Field>
      <Field id="dest-label" label="Name"><input id="dest-label" className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} /></Field>
      <Field id="dest-target" label={kind === "webhook" ? "Webhook address" : "Email address"} hint={kind === "webhook" ? "https only. Private and local addresses are refused. The server checks again." : "The server must verify the address before anything is sent."}>
        <input id="dest-target" className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)} autoComplete="off" />
      </Field>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Send a message when</legend>
        {SUBSCRIBABLE_EVENTS.map((k) => (
          <label key={k} className="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={events.includes(k)} onChange={() => setEvents((e) => (e.includes(k) ? e.filter((x) => x !== k) : [...e, k]))} />
            {EVENT_LABEL[k]}
          </label>
        ))}
      </fieldset>
      {error ? <p role="alert" className="text-sm text-security-rose-900">{error}</p> : null}
      {create.error ? <ErrorNotice title="The destination was not added" error={create.error} /> : null}
      <button type="button" className={primaryBtn} disabled={create.isPending} onClick={submit}>{create.isPending ? "Adding..." : "Add destination"}</button>
      <p className="text-xs text-slate-700">Messages contain ids, counts, severities, rule ids and a link. They never contain code, file paths or secrets.</p>
    </Section>
  );
}

function Deliveries({ list }: { list: NotificationDeliveryDto[] }) {
  return (
    <Section id="deliveries" title="Recent deliveries">
      {list.length === 0 ? <Empty>Nothing has been sent yet.</Empty> : (
        <ul className="space-y-2">
          {list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
              <StatusText tone={d.status === "delivered" ? "good" : d.status === "failed" ? "bad" : "neutral"}>{d.status}</StatusText>
              <span>{EVENT_LABEL[d.eventKind] ?? d.eventKind}</span>
              <span className="text-xs text-slate-700">{`${d.attempts} ${d.attempts === 1 ? "attempt" : "attempts"}${d.lastHttpStatus ? `, HTTP ${d.lastHttpStatus}` : ""}${d.lastAttemptAt ? `, ${formatDateTime(d.lastAttemptAt)}` : ""}`}</span>
              {d.lastErrorCode ? <span className="text-xs text-findings-orange-900">{DELIVERY_ERROR_TEXT[d.lastErrorCode] ?? d.lastErrorCode}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export default function NotificationsPage() {
  const me = useMyPermissions();
  const dests = useDestinations();
  const deliveries = useDeliveries();
  const isOwner = hasPermission(me.data?.permissions, "notifications.manage");
  return (
    <PageFrame
      path="/settings/notifications"
      title="Notifications"
      intro={
        <>
          <p>Get told when an audit finishes, a finding comes back, or a new critical finding appears. Send it to a webhook address or an email.</p>
          <p className="mt-1">Members can see destinations and what was sent. Only owners can change them. The signing secret for a webhook is shown once and never again.</p>
        </>
      }
    >
      <QueryBoundary query={dests} label="destinations" featureName="Notifications">
        {(list) => (
          <>
            <Destinations list={list} isOwner={isOwner} />
            {isOwner ? <AddDestination /> : null}
          </>
        )}
      </QueryBoundary>
      <QueryBoundary query={deliveries} label="deliveries">{(l) => <Deliveries list={l} />}</QueryBoundary>
      <UnavailableNotice feature="Email verification and sending">
        <p>There is no way to verify an email address from this page yet, so email destinations stay unverified and nothing is sent to them.</p>
      </UnavailableNotice>
    </PageFrame>
  );
}
