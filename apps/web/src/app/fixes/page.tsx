import { redirect } from "next/navigation";

/** The AI Fix Center lives at /remediation; keep the old path working. */
export default function FixesPage(): never {
  redirect("/remediation");
}
