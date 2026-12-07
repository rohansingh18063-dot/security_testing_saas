import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { SignupForm } from "@/components/auth/SignupForm";

export const metadata: Metadata = { title: "Create account | Audit Platform" };

export default function SignupPage() {
  return (
    <AuthCard
      title="Create your account"
      subtitle="Set up an organization and start auditing."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-audits-violet-700 underline">
            Sign in
          </Link>
        </>
      }
    >
      <SignupForm />
    </AuthCard>
  );
}
