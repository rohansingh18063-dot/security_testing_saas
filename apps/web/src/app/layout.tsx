import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { headers } from "next/headers";
import { AppShell } from "@/components/AppShell";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "Audit Platform",
  description: "Security and quality audits with explicit coverage.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the per-request header (set by middleware.ts) opts every page into
  // dynamic rendering, which Next needs to stamp its scripts with the CSP nonce.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en">
      <head>{nonce ? <meta name="csp-nonce" content={nonce} /> : null}</head>
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
