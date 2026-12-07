// react-dom/server only (no DOM library), like the other web component tests.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a>,
}));

import { Notice, WhatIsThis } from "./WhatIsThis";
import { SsoStart } from "./SsoStart";

describe("auth page chrome", () => {
  it("starts with the What is this page? box", () => {
    expect(renderToStaticMarkup(<WhatIsThis>Words.</WhatIsThis>)).toContain("What is this page?");
  });
  it("errors use role=alert", () => {
    expect(renderToStaticMarkup(<Notice tone="error">x</Notice>)).toContain('role="alert"');
  });
});

describe("SsoStart", () => {
  it("renders each callback result state honestly", () => {
    const err = renderToStaticMarkup(
      <SsoStart next="/" result={{ kind: "error", code: "domain_not_allowed", message: "Your email domain is not allowed for this organisation." }} />,
    );
    expect(err).toContain("domain is not allowed");
    expect(renderToStaticMarkup(<SsoStart next="/" result={{ kind: "verified" }} />)).toContain("Test sign-in verified");
    const none = renderToStaticMarkup(<SsoStart next="/" result={{ kind: "none" }} />);
    expect(none).not.toContain('role="alert"');
    expect(none).toContain("Organisation name");
    expect(none).toContain('href="/login"');
  });
});

describe("secrets stay out of caches and storage", () => {
  const src = readFileSync(new URL("./MfaEnrolStep.tsx", import.meta.url), "utf8");
  it("does not use react-query data hooks or web storage", () => {
    expect(src).not.toMatch(/buseQueryb|buseMutationb|setQueryData/);
    expect(src).not.toMatch(/localStorage|sessionStorage/);
  });
  it("wipes the holder in the effect cleanup and strips the fragment", () => {
    expect(src).toMatch(/return \(\) => \{[\s\S]*h\.clear\(\)/);
    expect(src).toMatch(/history\.replaceState/);
  });
  it("the challenge page strips the fragment too", () => {
    expect(readFileSync(new URL("./MfaStep.tsx", import.meta.url), "utf8")).toMatch(/history\.replaceState/);
  });
});
