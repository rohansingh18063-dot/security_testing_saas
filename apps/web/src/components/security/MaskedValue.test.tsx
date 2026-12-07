// Written, not yet run. Uses react-dom/server so no DOM test library is needed.
import { MASK_FIXED } from "@audit/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MaskedValue } from "./MaskedValue";

// Obviously fake, but shaped like real tokens so the mask check is exercised.
const FAKE_TOKENS = [
  "AKIAFAKEFAKEFAKE1234",
  "ghp_FAKEFAKEFAKEFAKEFAKEFAKE1234567890",
  "sk_" + "live_FAKEFAKEFAKE1234",
  "plain-password-123",
  "AKIA************extra",
  "************x",
  "",
];

describe("MaskedValue", () => {
  it.each(FAKE_TOKENS)("renders only the fixed mask for %j and never the input", (input) => {
    const html = renderToStaticMarkup(<MaskedValue value={input} />);
    expect(html).toContain(`>${MASK_FIXED}<`);
    if (input.length > 0) expect(html).not.toContain(input);
  });

  it.each([null, undefined, 42, { a: 1 }])("renders the fixed mask for non-string %j", (input) => {
    expect(renderToStaticMarkup(<MaskedValue value={input} />)).toContain(`>${MASK_FIXED}<`);
  });

  it("keeps a valid masked value with its public prefix", () => {
    expect(renderToStaticMarkup(<MaskedValue value={`AKIA${MASK_FIXED}`} />)).toContain(`>AKIA${MASK_FIXED}<`);
  });

  it("has the accessible label", () => {
    expect(renderToStaticMarkup(<MaskedValue value={MASK_FIXED} />)).toContain('aria-label="Value hidden for safety"');
  });
});
