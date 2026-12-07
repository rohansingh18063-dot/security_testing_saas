import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/AuthCard";
import { MfaStep } from "@/components/auth/MfaStep";

export const metadata: Metadata = { title: "Two-step sign-in | Audit Platform" };

export default function MfaPage() {
  return (
    <AuthCard title="Two-step sign-in" subtitle="Confirm it is you." footer={<>Codes are checked once and never stored in your browser.</>}>
      <MfaStep />
    </AuthCard>
  );
}
