"use client";

import { T2ModulePage } from "@/components/security-t2/T2ModulePage";
import { AUTH_CONFIG } from "@/components/security-t2/configs";

export default function AuthPage() {
  return <T2ModulePage config={AUTH_CONFIG} />;
}
