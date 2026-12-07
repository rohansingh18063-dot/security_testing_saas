"use client";

import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ModuleResultsPage, type ModuleResultsConfig } from "@/components/security/modules/ModuleResultsPage";
import { groupByInfraKind } from "@/components/security/modules/module-view";
import { useSecurityInfrastructure } from "@/lib/security-modules-api";

const CONFIG: ModuleResultsConfig = {
  slug: "infra",
  checkId: "infra_misconfig",
  checkName: "Infrastructure settings",
  areaLabel: "infrastructure",
  moduleName: "Infrastructure",
  groupHeading: "Resource kind",
  groupFindings: groupByInfraKind,
  cleanText: "No issues found in the assessed scope",
  notApplicableText:
    "This project has no Dockerfile, Docker Compose, Terraform, Kubernetes or CI files, so the infrastructure check had nothing to look at. This is not a pass.",
  note: (
    <p>
      Only the configuration files in your upload are checked, not any running system. The rules are a starter set that
      grows over time. Findings may include false positives.
    </p>
  ),
};

export default function InfrastructurePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="Infrastructure"
        trail={[{ label: "Security Center", href: "/security" }, { label: "Infrastructure" }]}
      />
      <WhatIsThisPage>
        <p>
          This page lists risky settings in the files that describe how your app is built and run: Dockerfiles, Docker
          Compose, Kubernetes, Terraform and CI pipelines. For example, a container that runs as the root user.
        </p>
        <p className="mt-2">
          Audits check infrastructure files only when the Infrastructure module is selected in the New audit wizard.
        </p>
      </WhatIsThisPage>
      <ModuleResultsPage config={CONFIG} useResults={useSecurityInfrastructure} />
    </div>
  );
}
