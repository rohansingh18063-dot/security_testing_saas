"use client";

import { T2ModulePage } from "@/components/security-t2/T2ModulePage";
import { RELIABILITY_CONFIG } from "@/components/security-t2/configs";

export default function ReliabilityPage() {
  return <T2ModulePage config={RELIABILITY_CONFIG} />;
}
