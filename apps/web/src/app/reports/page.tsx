import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { GenerateReportPanel } from "@/components/reports/GenerateReportPanel";
import { ReportsList } from "@/components/reports/ReportsList";

export default function ReportsPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="reports" />
      <WhatIsThisPage>
        <p>
          Reports are downloadable records of an audit. Every report states the audited version, the
          time, the scanners used, which modules were not assessed, and the limitations of the audit.
        </p>
        <p className="mt-2">
          Download links are private and expire after a few minutes. Ask for a new link whenever you
          need one.
        </p>
      </WhatIsThisPage>
      <GenerateReportPanel />
      <section aria-labelledby="reports-list-title" className="space-y-2">
        <h2 id="reports-list-title" className="font-heading text-lg font-semibold">
          Your reports
        </h2>
        <ReportsList />
      </section>
    </div>
  );
}
