"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { Empty, PageFrame, QueryBoundary, Section, StatusText, UnavailableNotice, navigateToHttps, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import { useCheckout, useInvoices, usePlans, usePortal, useSubscription, useUsage } from "@/lib/enterprise/api";
import { formatMicros, formatMoney, safeHttpsUrl } from "@/lib/enterprise/logic";
import { useMe } from "@/lib/session";
import type { InvoiceDto, PlanDto, SubscriptionDto, UsageSummaryDto } from "@/lib/enterprise/types";

function DisabledBanner() {
  return (
    <div role="status" className="space-y-1 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-sm text-findings-orange-900">
      <p className="font-semibold">Billing is switched off</p>
      <p>
        No payment provider is connected, nothing is charged, and plans cannot be changed or paid for. The details below are for information only. Usage is
        still counted so the estimate is ready when billing is switched on.
      </p>
    </div>
  );
}

function Plans({ plans, sub, canPay }: { plans: PlanDto[]; sub: SubscriptionDto; canPay: boolean }) {
  const checkout = useCheckout();
  const [navError, setNavError] = useState<string | null>(null);
  const on = sub.billingEnabled;
  return (
    <Section id="plans" title={on ? "Plans" : "Plans (information only)"}>
      {plans.length === 0 ? <Empty>No plans are listed.</Empty> : (
        <ul className="space-y-3">
          {plans.map((p) => (
            <li key={p.id} className="space-y-1 rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.name}</span>
                {p.id === sub.planId ? <StatusText tone="good">Your plan</StatusText> : null}
              </div>
              <p>{`${formatMoney(p.baseCents)} per month, ${p.includedAuditRuns} audit runs included. ${p.hardCapAuditRuns ? "Runs stop at the included amount." : `Extra runs ${formatMoney(p.overageCentsPerRun)} each.`}`}</p>
              <p className="text-xs text-slate-700">{`AI usage included: ${formatMicros(p.includedLlmCostMicros)}. Up to ${p.maxMonitoringSchedules} monitoring schedules, ${p.monitoringRunsPerMonth} scheduled runs a month, at least ${p.monitoringMinIntervalMin} minutes apart.`}</p>
              <button
                type="button"
                className={quietBtn}
                disabled={!on || !canPay || p.id === sub.planId || checkout.isPending}
                onClick={() => {
                  setNavError(null);
                  checkout.mutate({ planId: p.id }, { onSuccess: (r) => { if (!navigateToHttps(r.url)) setNavError("The payment address from the server was not secure (https), so it was not opened."); } });
                }}
              >
                {on ? "Choose this plan" : "Unavailable while billing is off"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {on && !canPay ? <p className="text-xs text-slate-700">Only an owner can change the plan.</p> : null}
      {navError ? <p role="alert" className="text-sm text-security-rose-900">{navError}</p> : null}
      {checkout.error ? <ErrorNotice title="Checkout could not start" error={checkout.error} /> : null}
    </Section>
  );
}

function Usage({ u }: { u: UsageSummaryDto }) {
  return (
    <Section id="usage" title="Usage this month">
      <p className="text-sm">{`${u.periodStart} to ${u.periodEnd} (UTC, end excluded)`}</p>
      <ul className="space-y-1 text-sm">
        <li>{`Audit runs: ${u.auditRuns} (${u.includedAuditRuns} included, ${u.remainingAuditRuns} left)`}</li>
        <li>{`Scheduled monitoring runs: ${u.monitoringRuns}`}</li>
        <li>{`AI usage: ${formatMicros(u.llmCostMicros)}`}</li>
      </ul>
      <h3 className="text-sm font-semibold">Estimate</h3>
      <p className="text-xs text-slate-700">This is an estimate from our own metering. It is not an invoice, and tax is not included.</p>
      <ul className="space-y-1 text-sm">
        {u.estimatedLines.map((l, i) => <li key={`${l.kind}-${i}`}>{`${l.description}: ${formatMoney(l.amountCents)}`}</li>)}
        <li className="font-medium">{`Estimated total: ${formatMoney(u.estimatedTotalCents)}`}</li>
      </ul>
    </Section>
  );
}

function Invoices({ list }: { list: InvoiceDto[] }) {
  return (
    <Section id="invoices" title="Invoices">
      {list.length === 0 ? <Empty>No invoices yet.</Empty> : (
        <ul className="space-y-2">
          {list.map((i) => {
            const link = safeHttpsUrl(i.hostedUrl);
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
                <StatusText>{i.status}</StatusText>
                <span>{`${formatMoney(i.amountDueCents, i.currency)} due, ${formatMoney(i.amountPaidCents, i.currency)} paid`}</span>
                <span className="text-xs text-slate-700">{i.issuedAt ? formatDateTime(i.issuedAt) : ""}</span>
                {link ? <a className="underline" href={link} target="_blank" rel="noopener noreferrer">View invoice</a> : null}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function BillingBody({ sub }: { sub: SubscriptionDto }) {
  const me = useMe();
  const plans = usePlans();
  const usage = useUsage();
  const invoices = useInvoices(sub.billingEnabled);
  const portal = usePortal();
  const [navError, setNavError] = useState<string | null>(null);
  const isOwner = me.data?.role === "owner";
  return (
    <>
      {!sub.billingEnabled ? <DisabledBanner /> : null}
      <Section id="subscription" title="Your subscription">
        <ul className="space-y-1 text-sm">
          <li>Plan: <span className="font-medium">{sub.planId}</span> <StatusText tone={sub.billingEnabled ? "neutral" : "warn"}>{sub.status}</StatusText></li>
          {sub.currentPeriodEnd ? <li>{`Current period ends ${formatDateTime(sub.currentPeriodEnd)}`}</li> : null}
          {sub.cancelAtPeriodEnd ? <li>Cancels at the end of the period.</li> : null}
        </ul>
        <button
          type="button"
          className={primaryBtn}
          disabled={!sub.billingEnabled || !isOwner || portal.isPending}
          onClick={() => {
            setNavError(null);
            portal.mutate(undefined, { onSuccess: (r) => { if (!navigateToHttps(r.url)) setNavError("The address from the server was not secure (https), so it was not opened."); } });
          }}
        >
          {sub.billingEnabled ? "Manage payment details" : "Unavailable while billing is off"}
        </button>
        {sub.billingEnabled && !isOwner ? <p className="text-xs text-slate-700">Only an owner can manage billing.</p> : null}
        {navError ? <p role="alert" className="text-sm text-security-rose-900">{navError}</p> : null}
        {portal.error ? <ErrorNotice title="The billing portal could not open" error={portal.error} /> : null}
      </Section>
      <QueryBoundary query={plans} label="plans">{(p) => <Plans plans={p} sub={sub} canPay={isOwner} />}</QueryBoundary>
      <QueryBoundary query={usage} label="usage">{(u) => <Usage u={u} />}</QueryBoundary>
      {sub.billingEnabled ? (
        <QueryBoundary query={invoices} label="invoices" forbiddenWhat="invoices">{(l) => <Invoices list={l} />}</QueryBoundary>
      ) : (
        <Section id="invoices" title="Invoices"><Empty>No invoices while billing is off.</Empty></Section>
      )}
      <UnavailableNotice feature="Downloading invoices as files, changing tax details and cancelling from this page">
        <p>The server offers a hosted payment portal and invoice links only. Use &quot;Manage payment details&quot; once billing is on.</p>
      </UnavailableNotice>
    </>
  );
}

export default function BillingPage() {
  const sub = useSubscription();
  return (
    <PageFrame
      path="/settings/billing"
      title="Billing"
      intro={
        <>
          <p>Your plan, this month&apos;s usage and invoices.</p>
          <p className="mt-1">Billing can be switched off for the whole platform. When it is off this page says so, shows information only, and every payment action is disabled.</p>
        </>
      }
    >
      <QueryBoundary query={sub} label="billing">{(s) => <BillingBody sub={s} />}</QueryBoundary>
    </PageFrame>
  );
}
