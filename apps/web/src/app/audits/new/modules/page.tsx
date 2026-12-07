import { ModulesStep } from "@/components/audit-wizard/ModulesStep";
import { WizardShell } from "@/components/audit-wizard/WizardShell";

export default function NewAuditModulesPage() {
  return (
    <WizardShell step={1} title="Modules">
      <ModulesStep />
    </WizardShell>
  );
}
