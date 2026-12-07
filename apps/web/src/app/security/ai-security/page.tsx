"use client";

import { T2ModulePage } from "@/components/security-t2/T2ModulePage";
import { AI_SECURITY_CONFIG } from "@/components/security-t2/configs";

export default function AiSecurityPage() {
  return <T2ModulePage config={AI_SECURITY_CONFIG} />;
}
