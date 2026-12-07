"use client";

import { T2ModulePage } from "@/components/security-t2/T2ModulePage";
import { TESTS_CONFIG } from "@/components/security-t2/configs";

export default function TestsPage() {
  return <T2ModulePage config={TESTS_CONFIG} />;
}
