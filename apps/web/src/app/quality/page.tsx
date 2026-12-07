"use client";

// Code quality (module 09). Reuses the indigo Architecture theme (no separate module theme exists; see the
// integration note about the sidebar entry and matchModule).
import { AuditSource } from "@/components/architecture/AuditSource";
import { QualityReport } from "@/components/architecture/QualityReport";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";

export default function QualityPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        module="architecture"
        title="Code quality"
        trail={[{ label: "Architecture Explorer", href: "/architecture" }, { label: "Code quality" }]}
      />
      <WhatIsThisPage>
        <p>
          This page points out parts of your code that are hard to read or change: very large files, very complex
          functions, files that import each other in a loop, and files nothing else uses. These are suggestions, not bugs.
        </p>
        <p className="mt-2">
          Code quality is checked only when the Code quality module is selected in the New audit wizard, and only for the
          languages the analyser can read.
        </p>
      </WhatIsThisPage>
      <AuditSource what="the Code quality module">{({ auditId }) => <QualityReport auditId={auditId} />}</AuditSource>
    </div>
  );
}
