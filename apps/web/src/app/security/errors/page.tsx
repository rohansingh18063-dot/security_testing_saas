"use client";

import { T2ModulePage } from "@/components/security-t2/T2ModulePage";
import { ERRORS_CONFIG } from "@/components/security-t2/configs";

export default function ErrorsPage() {
  return <T2ModulePage config={ERRORS_CONFIG} />;
}
