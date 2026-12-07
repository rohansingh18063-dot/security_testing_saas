import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/AuthCard";
import { MfaEnrolStep } from "@/components/auth/MfaEnrolStep";

export const metadata: Metadata = { title: "Set up two-step sign-in | Audit Platform" };

export default function MfaEnrolPage() {
  return (
    <AuthCard
      title="Set up two-step sign-in"
      subtitle="Required by your organisation."
      footer={<>The setup key is held in memory on this page only.</>}
    >
      <MfaEnrolStep />
    </AuthCard>
  );
}
