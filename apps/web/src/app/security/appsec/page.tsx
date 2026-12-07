"use client";

import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ModuleResultsPage, type ModuleResultsConfig } from "@/components/security/modules/ModuleResultsPage";
import { groupByOwasp } from "@/components/security/modules/module-view";
import { useSecurityAppsec } from "@/lib/security-modules-api";

const CONFIG: ModuleResultsConfig = {
  slug: "appsec",
  checkId: "appsec_static_rules",
  checkName: "Application code rules",
  areaLabel: "application code",
  moduleName: "Application code",
  groupHeading: "OWASP Top 10 category",
  groupFindings: groupByOwasp,
  cleanText: "No issues found in the assessed scope",
  notApplicableText:
    "This project has no JavaScript, TypeScript or Python files, so the application code rules had nothing to check. This is not a pass.",
  note: (
    <p>
      The rules are a starter set that grows over time, so a result here only covers what those rules can see. Findings
      may include false positives.
    </p>
  ),
};

export default function AppSecPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="Application code"
        trail={[{ label: "Security Center", href: "/security" }, { label: "Application code" }]}
      />
      <WhatIsThisPage>
        <p>
          This page lists common coding mistakes found in your project&apos;s own JavaScript, TypeScript and Python
          files, such as building database queries from user input. Findings are grouped by the OWASP Top 10, a widely
          used list of web security risk categories.
        </p>
        <p className="mt-2">
          Audits check application code only when the Application code module is selected in the New audit wizard.
        </p>
      </WhatIsThisPage>
      <ModuleResultsPage config={CONFIG} useResults={useSecurityAppsec} />
    </div>
  );
}
