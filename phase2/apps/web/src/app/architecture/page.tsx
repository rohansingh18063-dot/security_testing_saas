"use client";

// Replaces the Phase 1 stub. Indigo module theme; docs/09 section 4.6.
import { ArchitectureExplorer } from "@/components/architecture/ArchitectureExplorer";
import { AuditSource } from "@/components/architecture/AuditSource";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";

export default function ArchitecturePage() {
  return (
    <div className="space-y-6">
      <PageHeader module="architecture" />
      <WhatIsThisPage>
        <p>
          The Architecture Explorer draws a map of your project: which folders and modules use which others, and how the
          system connects to outside services. It is built from the code of your latest finished audit.
        </p>
        <p className="mt-2">
          A solid line means the connection was found in the code, and you can click it to see the file and line. A dashed
          line means it is only inferred, a guess from names or folder layout, and may be wrong. The map shows structure,
          not whether anything is secure.
        </p>
        <p className="mt-2">
          Architecture is checked only when the Architecture module is selected in the New audit wizard.
        </p>
      </WhatIsThisPage>
      <AuditSource what="the Architecture module">{({ auditId }) => <ArchitectureExplorer auditId={auditId} />}</AuditSource>
    </div>
  );
}
