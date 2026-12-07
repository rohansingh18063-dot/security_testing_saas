import type { Metadata } from "next";
import type { ComponentState, PublicIncident } from "@audit/shared";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { INCIDENT_LABEL, STATE_LABEL, formatUtc, loadStatus } from "./status-data";

export const metadata: Metadata = {
  title: "Service status",
  description: "Current service status and incident history, posted by our team.",
};

const card = "rounded-xl border border-overview-blue-200 bg-white p-4";

// Light pastel chip per state; the label text always carries the meaning (colour is never the only signal).
const CHIP: Record<ComponentState, string> = {
  operational: "bg-fixes-emerald-100 text-fixes-emerald-900",
  maintenance: "bg-reports-sky-100 text-reports-sky-900",
  degraded: "bg-performance-amber-100 text-performance-amber-900",
  partial_outage: "bg-findings-orange-100 text-findings-orange-900",
  major_outage: "bg-security-rose-100 text-security-rose-900",
};

function IncidentCard({ i }: { i: PublicIncident }) {
  return (
    <article className={card}>
      <h3 className="font-semibold">{i.title}</h3>
      <p className="mt-1 text-sm">
        {STATE_LABEL[i.impact]}. {INCIDENT_LABEL[i.status]}. Started {formatUtc(i.startedAt)}
        {i.resolvedAt ? `, resolved ${formatUtc(i.resolvedAt)}` : ""}.
      </p>
      <ol className="mt-2 space-y-2 border-l-2 border-overview-blue-200 pl-3 text-sm">
        {i.updates.map((u, idx) => (
          <li key={idx}>
            <span className="font-medium">{INCIDENT_LABEL[u.status]}</span> ({formatUtc(u.postedAt)})
            {/* Plain text node: React escapes it. Never rendered as HTML. */}
            <p className="whitespace-pre-line">{u.body}</p>
          </li>
        ))}
      </ol>
    </article>
  );
}

export default async function StatusPage() {
  const status = await loadStatus();

  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">Service status</h1>

      <WhatIsThisPage>
        <p>
          This page lists the parts of the service and any problems our team has reported. It is updated by hand by our
          staff. It is not an automatic monitor, so &quot;no incident posted&quot; means we have not reported a problem,
          not that we have measured that everything works.
        </p>
      </WhatIsThisPage>

      {!status ? (
        <section className={card} role="status">
          <h2 className="font-semibold">We could not load the status right now</h2>
          <p className="mt-1 text-sm">
            This does not tell you whether the service is up or down. Please try again in a minute. If you are an
            existing customer, use your support contact.
          </p>
        </section>
      ) : (
        <>
          <p className="text-sm">Last loaded {formatUtc(status.generatedAt)}.</p>

          <section aria-labelledby="components" className={card}>
            <h2 id="components" className="font-heading text-lg font-semibold">Parts of the service</h2>
            {status.components.length === 0 ? (
              <p className="mt-2 text-sm">No components are listed yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-overview-blue-100">
                {status.components.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <p className="font-medium">{c.name}</p>
                      <p className="text-sm">{c.description}</p>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-sm font-medium ${CHIP[c.state]}`}>
                      {STATE_LABEL[c.state]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="open" className="space-y-3">
            <h2 id="open" className="font-heading text-lg font-semibold">Open incidents</h2>
            {status.openIncidents.length === 0 ? (
              <p className={`${card} text-sm`}>No incidents are open right now.</p>
            ) : (
              status.openIncidents.map((i) => <IncidentCard key={i.id} i={i} />)
            )}
          </section>

          <section aria-labelledby="recent" className="space-y-3">
            <h2 id="recent" className="font-heading text-lg font-semibold">Resolved in the last 90 days</h2>
            {status.recentIncidents.length === 0 ? (
              <p className={`${card} text-sm`}>No incidents were reported in the last 90 days.</p>
            ) : (
              status.recentIncidents.map((i) => <IncidentCard key={i.id} i={i} />)
            )}
          </section>
        </>
      )}
    </>
  );
}
