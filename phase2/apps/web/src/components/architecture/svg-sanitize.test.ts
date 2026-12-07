import { describe, expect, it } from "vitest";
import { buildExportSvg, isSafeAttrValue, sanitizeCss, sanitizeSvg } from "./svg-sanitize";

const wrap = (inner: string) => `<svg id="d1" viewBox="0 0 100 50" width="100%" style="max-width: 100px">${inner}</svg>`;

describe("sanitizeSvg: removes active content", () => {
  it("drops script elements with their content", () => {
    const r = sanitizeSvg(wrap(`<script>alert(1)</script><g id="a"></g>`));
    expect(r.svg).not.toMatch(/script|alert/i);
    expect(r.svg).toContain('<g id="a"></g>');
  });

  it("drops foreignObject and everything inside it", () => {
    const r = sanitizeSvg(wrap(`<foreignObject><div onclick="x()"><img src=x onerror=y()></div></foreignObject><g/>`));
    expect(r.svg).not.toMatch(/foreignobject|div|img|onerror|onclick/i);
  });

  it("drops event attributes of any case", () => {
    const r = sanitizeSvg(wrap(`<g onclick="x()" OnLoad="y()" onmouseover='z()' id="ok"></g>`));
    expect(r.svg).not.toMatch(/on[a-z]+=/i);
    expect(r.svg).toContain('id="ok"');
  });

  it("drops href and xlink:href and removes <a>, <use>, <image>", () => {
    const r = sanitizeSvg(
      wrap(`<a href="javascript:alert(1)"><text>x</text></a><use href="#a"/><image href="http://evil/x.png"/><path d="M0 0" xlink:href="javascript:1"/>`),
    );
    expect(r.svg).not.toMatch(/href|javascript|<a|<use|<image/i);
    expect(r.svg).toContain('<path d="M0 0"/>');
  });

  it("drops attribute values that hide a script scheme behind entities or case", () => {
    const r = sanitizeSvg(wrap(`<path d="M0 0" fill="jav&#x61;script:alert(1)" stroke="JaVaScRiPt:1"/>`));
    expect(r.svg).not.toMatch(/javascript|jav&/i);
  });

  it("drops animation elements that can set href or attributes", () => {
    const r = sanitizeSvg(wrap(`<a><animate attributeName="href" values="javascript:alert(1)"/></a><set attributeName="onload" to="x()"/><g/>`));
    expect(r.svg).not.toMatch(/animate|set |attributeName|javascript/i);
  });

  it("drops comments, CDATA, doctype and processing instructions", () => {
    const r = sanitizeSvg(`<?xml version="1.0"?><!DOCTYPE svg><!-- <script>x</script> -->` + wrap(`<![CDATA[<script>x</script>]]><g/>`));
    expect(r.svg).not.toMatch(/<!|<\?|script|CDATA/i);
  });

  it("escapes stray '<' and keeps text nodes as text", () => {
    const r = sanitizeSvg(wrap(`<text>a &lt; b &amp; c < d <b>bold</b></text>`));
    expect(r.svg).toContain("<text>a &lt; b &amp; c &lt; d bold</text>");
  });

  it("does not let an unclosed script swallow-and-leak: the remainder is dropped", () => {
    const r = sanitizeSvg(wrap(`<g id="a"/><script>alert(1)<g id="b"/>`));
    expect(r.svg).not.toMatch(/alert|script/i);
  });

  it("returns an empty svg when there is no svg root", () => {
    expect(sanitizeSvg(`<div>hi</div>`)).toEqual({ svg: "", css: "" });
    expect(sanitizeSvg(``)).toEqual({ svg: "", css: "" });
  });

  it("ignores everything outside the svg root", () => {
    const r = sanitizeSvg(`<p>before</p>${wrap("<g/>")}<p>after</p>`);
    expect(r.svg.startsWith("<svg")).toBe(true);
    expect(r.svg.endsWith("</svg>")).toBe(true);
    expect(r.svg).not.toMatch(/before|after/);
  });

  it("closes unbalanced tags it keeps", () => {
    const r = sanitizeSvg(`<svg><g><g><text>x`);
    expect(r.svg).toBe('<svg xmlns="http://www.w3.org/2000/svg"><g><g><text>x</text></g></g></svg>');
  });
});

describe("sanitizeSvg: attributes and styles", () => {
  it("keeps only allow-listed attributes and sets the SVG namespace on the root", () => {
    const r = sanitizeSvg(`<svg viewBox="0 0 10 10" data-x="1" tabindex="0" xmlns="http://evil.example"><rect x="1" y="2" width="3" height="4" foo="bar"/></svg>`);
    expect(r.svg).toContain('viewBox="0 0 10 10"');
    expect(r.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(r.svg).not.toMatch(/data-x|tabindex|foo|evil/);
  });

  it("allows only local url(#id) references", () => {
    expect(isSafeAttrValue("marker-end", "url(#arrow_1)")).toBe(true);
    expect(isSafeAttrValue("marker-end", "url(http://evil/x)")).toBe(false);
    expect(isSafeAttrValue("marker-end", "url(data:image/svg+xml;base64,AAAA)")).toBe(false);
    expect(isSafeAttrValue("class", "url(#a)")).toBe(false);
  });

  it("rejects values with markup, entities or control characters", () => {
    for (const v of ["a<b", "a>b", "a&amp;b", "a`b", "a\u0000b", "a\nb"]) expect(isSafeAttrValue("d", v)).toBe(false);
    expect(isSafeAttrValue("d", "M0 0 L10 10")).toBe(true);
  });

  it("restricts id, class and transform values", () => {
    expect(isSafeAttrValue("id", "1abc")).toBe(false);
    expect(isSafeAttrValue("id", "arch-1_L_n1_n2_0")).toBe(true);
    expect(isSafeAttrValue("class", "node default kFolder")).toBe(true);
    expect(isSafeAttrValue("transform", "translate(10, 20)")).toBe(true);
    expect(isSafeAttrValue("transform", "translate(10) foo;bar")).toBe(false);
  });

  it("converts allow-listed style declarations to attributes and drops the style attribute", () => {
    const r = sanitizeSvg(wrap(`<rect style="fill:#e8f1fb !important; stroke:#7aa6d6; behavior:url(x); background:url(javascript:1)"/>`));
    expect(r.svg).not.toMatch(/style=|behavior|background|javascript/);
    expect(r.svg).toContain('fill="#e8f1fb"');
    expect(r.svg).toContain('stroke="#7aa6d6"');
  });

  it("removes <style> elements from the markup and returns their filtered CSS", () => {
    const r = sanitizeSvg(
      wrap(`<style>#d1 .kFolder>*{fill:#e8f1fb!important} #d1 .a{background:url(http://evil/)} body{display:none} @import url(x);</style><g/>`),
      "d1",
    );
    expect(r.svg).not.toMatch(/<style/i);
    expect(r.css).toContain("#d1 .kFolder>*{fill:#e8f1fb!important}");
    expect(r.css).not.toMatch(/evil|body|@import|url\(/);
  });

  it("keeps inferred (dotted) edges dashed and visible even when no CSS is applied", () => {
    const r = sanitizeSvg(
      wrap(`<g class="edgePaths"><path id="L_n1_n2_0" class="edge-thickness-normal edge-pattern-dotted flowchart-link" d="M0 0L10 10"/></g>`),
    );
    expect(r.svg).toContain('stroke-dasharray="4 3"');
    expect(r.svg).toContain('fill="none"');
  });

  it("does not dash a confirmed (solid) edge", () => {
    const r = sanitizeSvg(wrap(`<path class="edge-pattern-solid flowchart-link" d="M0 0L10 10"/>`));
    expect(r.svg).not.toContain("stroke-dasharray");
    expect(r.svg).toContain('stroke="#64748b"');
  });

  it("gives node shapes a pastel fallback fill (never the browser's black default)", () => {
    const r = sanitizeSvg(wrap(`<g class="node default"><rect width="10" height="10"/></g><marker id="m1"><path d="M0 0"/></marker>`));
    expect(r.svg).toContain('<rect width="10" height="10" fill="#eef2ff" stroke="#6366f1"/>');
    expect(r.svg).toContain('<marker id="m1"><path d="M0 0"/></marker>');
  });
});

describe("sanitizeCss", () => {
  it("keeps scoped rules with allow-listed properties", () => {
    const css = sanitizeCss("#d1{font-family:sans-serif;font-size:16px} #d1 .x, #d1 .y{fill:#fff;stroke:#333}", "d1");
    expect(css).toContain("#d1{font-family:sans-serif;font-size:16px}");
    expect(css).toContain("#d1 .x,#d1 .y{fill:#fff;stroke:#333}");
  });

  it("drops rules that are not scoped to the diagram (cannot restyle the app)", () => {
    expect(sanitizeCss("body{display:none} .btn{fill:red} #other .a{fill:red} #d10 .a{fill:red}", "d1")).toBe("");
    expect(sanitizeCss("#d1 .a, body{fill:red}", "d1")).toBe("");
  });

  it("drops at-rules, nested blocks, url(), expression(), var(), escapes and unknown properties", () => {
    const css = sanitizeCss(
      "@import url(http://evil); @font-face{font-family:x;src:url(http://evil)} @media (min-width:1px){#d1 a{fill:red}} " +
        "#d1 .a{fill:url(http://evil)} #d1 .b{fill:var(--x)} #d1 .c{stroke:\\72ed} #d1 .d{position:fixed;fill:#111}",
      "d1",
    );
    expect(css).toBe("#d1 .d{fill:#111}");
  });

  it("drops rules whose selector has odd characters and stops on unbalanced braces", () => {
    expect(sanitizeCss("#d1 .a\\{{fill:red}", "d1")).toBe("");
    expect(sanitizeCss("#d1 .a{fill:red} #d1 .b{fill:blue", "d1")).toBe("#d1 .a{fill:red}");
  });

  it("strips comments", () => {
    expect(sanitizeCss("/* x */ #d1 .a{/* y */fill:red}", "d1")).toBe("#d1 .a{fill:red}");
  });
});

describe("buildExportSvg", () => {
  it("embeds the filtered css right after the opening svg tag", () => {
    const out = buildExportSvg({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>', css: "#d1 .a{fill:red}" });
    expect(out).toBe('<svg xmlns="http://www.w3.org/2000/svg"><style>#d1 .a{fill:red}</style><g/></svg>');
  });

  it("returns the svg unchanged without css and '' without svg", () => {
    expect(buildExportSvg({ svg: "<svg></svg>", css: "" })).toBe("<svg></svg>");
    expect(buildExportSvg({ svg: "", css: "x" })).toBe("");
  });
});
