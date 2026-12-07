import { PlanStep } from "@/components/audit-wizard/PlanStep";
import { WizardShell } from "@/components/audit-wizard/WizardShell";

export default function NewAuditPlanPage() {
  return (
    <WizardShell step={2} title="Plan preview">
      <PlanStep />
    </WizardShell>
  );
}
