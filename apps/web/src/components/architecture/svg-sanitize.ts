// Allow-list sanitizer for the SVG text produced by the Mermaid library.
//
// WHY THIS EXISTS: the diagram text is built from names found in scanned (untrusted) repositories. buildMermaid
// already allow-lists labels and Mermaid runs with securityLevel 'strict', but the SVG is inserted into our page
// as markup. A bug or an unexpected library version must not be able to put script, event handlers, links or
// foreign HTML into the page. So the SVG is NOT trusted: it is re-built here from a fixed allow-list of tags and
// attributes. Anything not on the list is dropped, not "cleaned".
//
// WHY STRING-BASED: no DOM is needed, so it is deterministic, runs in the unit tests (node environment) and cannot
// be tricked by browser parser differences while we inspect it (we never parse into a live document).
//
// CSP NOTE (apps/web/src/middleware.ts): style-src has a nonce and no 'unsafe-inline', which blocks `style="..."`
// attributes and un-nonced <style> elements. Mermaid emits both. So:
//  - <style> elements are removed from the SVG and their text is returned separately, filtered by sanitizeCss
//    (scoped to the diagram id, property allow-list, no url()/@import). The component applies it with a
//    constructable stylesheet (document.adoptedStyleSheets). UNVERIFIED: that this is accepted under the app's CSP
//    in every supported browser; the fallbacks below keep the diagram readable without it.
//  - `style` attributes are converted to presentation attributes (fill, stroke, ...) for an allow-listed set of
//    properties, because presentation attributes are not blocked by CSP.
//  - Fallback presentation attributes keep edges visible and DASHED for inferred links even when no stylesheet
//    could be applied (dashed = inferred must never depend on a stylesheet loading). The Mermaid class names used
//    for that (flowchart-link, edge-pattern-dotted, edge-pattern-dashed, node) are from memory of Mermaid 10/11
//    output and UNVERIFIED; the edge list stays the reliable alternative.

const ALLOWED_TAGS = [
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polygon",
  "polyline",
  "text",
  "tspan",
  "defs",
  "marker",
  "title",
  "desc",
  "clipPath",
  "linearGradient",
  "radialGradient",
  "stop",
] as const;
const TAG_CANON = new Map<string, string>(ALLOWED_TAGS.map((t) => [t.toLowerCase(), t]));

/** Elements removed together with everything inside them (lower case). */
const DROP_WITH_CONTENT = new Set([
  "script",
  "style",
  "foreignobject",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "noscript",
  "template",
  "animate",
  "animatetransform",
  "animatemotion",
  "set",
  "use",
  "image",
  "audio",
  "video",
  "canvas",
  "link",
  "meta",
  "base",
  "form",
  "input",
  "textarea",
  "button",
  "select",
  "math",
  "svg:script",
  "a",
]);

const ALLOWED_ATTRS = [
  "id",
  "class",
  "d",
  "points",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "dx",
  "dy",
  "width",
  "height",
  "rx",
  "ry",
  "cx",
  "cy",
  "r",
  "transform",
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "fill-opacity",
  "opacity",
  "marker-start",
  "marker-mid",
  "marker-end",
  "clip-path",
  "viewBox",
  "preserveAspectRatio",
  "version",
  "role",
  "aria-roledescription",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "text-anchor",
  "dominant-baseline",
  "font-size",
  "font-family",
  "font-weight",
  "refX",
  "refY",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "orient",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientUnits",
  "gradientTransform",
  "xmlns",
  "focusable",
] as const;
const ATTR_CANON = new Map<string, string>(ALLOWED_ATTRS.map((a) => [a.toLowerCase(), a]));

/** Properties a `style` attribute may carry over as presentation attributes. */
const STYLE_TO_ATTR = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-opacity",
  "fill-opacity",
  "opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "text-anchor",
  "font-size",
  "font-family",
  "font-weight",
]);

const MAX_ATTR_VALUE = 100_000;
const SVG_NS = "http://www.w3.org/2000/svg";
const LOCAL_URL = /^url\(#[A-Za-z0-9_.:-]+\)$/;
const URL_ATTRS = new Set(["fill", "stroke", "marker-start", "marker-mid", "marker-end", "clip-path"]);

/** True when the attribute value is safe to emit. No '&' at all, so no entity can hide a scheme. */
export function isSafeAttrValue(name: string, value: string): boolean {
  if (value.length > MAX_ATTR_VALUE) return false;
  // eslint-disable-next-line no-control-regex
  if (/[&<>`\u0000-\u001f\u007f]/.test(value)) return false;
  const lower = value.toLowerCase();
  if (/(javascript|vbscript|data|file|blob):/.test(lower) || lower.includes("expression(") || lower.includes("@import")) {
    return false;
  }
  if (lower.includes("url(")) return URL_ATTRS.has(name) && LOCAL_URL.test(value.trim());
  if (name === "xmlns") return value === SVG_NS;
  if (name === "id") return /^[A-Za-z][A-Za-z0-9_.:-]{0,200}$/.test(value);
  if (name === "class") return /^[A-Za-z0-9_.:\- ]{0,500}$/.test(value);
  if (name === "transform" || name === "gradientTransform") return /^[A-Za-z0-9 .,()+\-eE]*$/.test(value);
  return true;
}

function escText(s: string): string {
  return s
    .replace(/&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Skips an element and its content; returns the inner text and the index after the closing tag. */
function skipElement(src: string, from: number, lname: string): { inner: string; end: number } {
  const re = new RegExp(`<(/?)${lname.replace(/[^a-z0-9:_-]/g, "")}(?=[\\s/>])[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m[1] === "/") {
      depth -= 1;
      if (depth === 0) return { inner: src.slice(from, m.index), end: re.lastIndex };
    } else if (!m[0].endsWith("/>")) {
      depth += 1;
    }
  }
  // Never closed: drop the rest rather than guess where it ends.
  return { inner: "", end: src.length };
}

const TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const SHAPES = new Set(["rect", "polygon", "circle", "ellipse", "path"]);

export interface SanitizedSvg {
  /** Re-built SVG markup ('' when the input had no usable <svg> root). Contains no style attribute or element. */
  svg: string;
  /** Filtered stylesheet text (may be ''). Already scoped; safe to place in a constructable stylesheet. */
  css: string;
}

/**
 * Re-builds an SVG string from the allow-list. `scopeId` is the id Mermaid gave the diagram: stylesheet rules that
 * are not scoped to it are dropped so they cannot restyle the rest of the app.
 */
export function sanitizeSvg(raw: string, scopeId?: string): SanitizedSvg {
  const src = String(raw);
  const n = src.length;
  let out = "";
  let css = "";
  let i = 0;
  const stack: { name: string; tokens: string[] }[] = [];

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      out += escText(src.slice(i));
      break;
    }
    if (lt > i) out += escText(src.slice(i, lt));
    i = lt;
    if (src.startsWith("<!--", i)) {
      const e = src.indexOf("-->", i + 4);
      i = e === -1 ? n : e + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", i)) {
      const e = src.indexOf("]]>", i + 9);
      i = e === -1 ? n : e + 3;
      continue;
    }
    if (src[i + 1] === "!" || src[i + 1] === "?") {
      const e = src.indexOf(">", i);
      i = e === -1 ? n : e + 1;
      continue;
    }
    TAG_RE.lastIndex = i;
    const m = TAG_RE.exec(src);
    if (!m) {
      out += "&lt;";
      i += 1;
      continue;
    }
    i = TAG_RE.lastIndex;
    const closing = m[1] === "/";
    const lname = (m[2] as string).toLowerCase();
    const attrStr = m[3] as string;
    const selfClosing = /\/\s*$/.test(attrStr);

    if (!closing && DROP_WITH_CONTENT.has(lname)) {
      if (!selfClosing) {
        const r = skipElement(src, i, lname);
        if (lname === "style") css += `\n${r.inner}`;
        i = r.end;
      }
      continue;
    }
    const canon = TAG_CANON.get(lname);
    if (!canon) continue; // unknown tag: drop the tag itself, keep filtered children

    if (closing) {
      let k = stack.length - 1;
      while (k >= 0 && (stack[k] as { name: string }).name !== canon) k--;
      if (k >= 0) {
        while (stack.length > k) out += `</${(stack.pop() as { name: string }).name}>`;
      }
      continue;
    }

    // ---- attributes ----
    const attrs: Record<string, string> = {};
    let styleValue = "";
    const body = attrStr.replace(/\/\s*$/, "");
    ATTR_RE.lastIndex = 0;
    for (let a = ATTR_RE.exec(body); a; a = ATTR_RE.exec(body)) {
      const an = (a[1] as string).toLowerCase();
      const value = a[2] ?? a[3] ?? a[4] ?? "";
      if (an === "style") {
        styleValue = value;
        continue;
      }
      const attrCanon = ATTR_CANON.get(an);
      if (!attrCanon || !isSafeAttrValue(attrCanon, value) || attrCanon in attrs) continue;
      attrs[attrCanon] = value;
    }
    // style="fill:#fff;stroke:#333" -> presentation attributes (style attributes are blocked by the CSP).
    for (const decl of styleValue.split(";")) {
      const idx = decl.indexOf(":");
      if (idx === -1) continue;
      const prop = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).replace(/!important/i, "").trim();
      if (!STYLE_TO_ATTR.has(prop) || !/^[#A-Za-z0-9 .,%()'"-]+$/.test(val) || !isSafeAttrValue(prop, val)) continue;
      attrs[prop] = val; // CSS beats attributes, so the style value wins
    }

    // ---- fallbacks that do not depend on a stylesheet ----
    const tokens = (attrs["class"] ?? "").split(/\s+/).filter(Boolean);
    if (canon === "path" && tokens.includes("flowchart-link")) {
      attrs["fill"] ??= "none";
      attrs["stroke"] ??= "#64748b";
      attrs["stroke-width"] ??= "1.5";
      // Inferred links are drawn dashed by buildMermaid ('-.->'); keep that visible without CSS.
      if (tokens.includes("edge-pattern-dotted") || tokens.includes("edge-pattern-dashed")) {
        attrs["stroke-dasharray"] ??= "4 3";
      }
    } else if (SHAPES.has(canon) && stack.some((s) => s.tokens.includes("node")) && !("fill" in attrs)) {
      attrs["fill"] = "#eef2ff";
      attrs["stroke"] ??= "#6366f1";
    }

    if (canon === "svg" && stack.length === 0) attrs["xmlns"] = SVG_NS;
    const attrText = Object.entries(attrs)
      .map(([k, v]) => ` ${k}="${v.replace(/"/g, "&quot;")}"`)
      .join("");
    if (selfClosing) {
      out += `<${canon}${attrText}/>`;
    } else {
      out += `<${canon}${attrText}>`;
      stack.push({ name: canon, tokens });
    }
  }
  while (stack.length > 0) out += `</${(stack.pop() as { name: string }).name}>`;

  // Keep only the outermost <svg>...</svg> (anything outside it is not part of the diagram).
  const start = out.indexOf("<svg");
  const end = out.lastIndexOf("</svg>");
  const svg = start === -1 || end === -1 || end < start ? "" : out.slice(start, end + "</svg>".length);
  return { svg, css: svg === "" ? "" : sanitizeCss(css, scopeId) };
}

// ---- CSS ----

const CSS_PROPS = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "fill-opacity",
  "opacity",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "cursor",
  "display",
  "visibility",
]);

/**
 * Keeps only rules whose every selector starts with `#scopeId` (when given), uses simple selector characters, and
 * whose declarations are allow-listed properties with plain values. Drops at-rules (@import, @font-face,
 * @keyframes, @media, ...), anything with url(), expression(), var(), backslash escapes or markup characters.
 */
export function sanitizeCss(raw: string, scopeId?: string): string {
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  const scopeRe = scopeId ? new RegExp(`^#${scopeId.replace(/[^A-Za-z0-9_-]/g, "")}(?![A-Za-z0-9_-])`) : null;
  const rules: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    const open = text.indexOf("{", pos);
    if (open === -1) break;
    const selectorText = text.slice(pos, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === "{") depth++;
      else if (text[j] === "}") depth--;
      j++;
    }
    if (depth !== 0) break; // unbalanced: stop, keep what was already accepted
    const bodyText = text.slice(open + 1, j - 1);
    pos = j;
    if (selectorText === "" || selectorText.startsWith("@") || bodyText.includes("{")) continue;
    if (!/^[A-Za-z0-9_\s.#>*,:[\]="'~+()^$|-]+$/.test(selectorText)) continue;
    const selectors = selectorText.split(",").map((s) => s.trim());
    if (selectors.some((s) => s === "" || (scopeRe !== null && !scopeRe.test(s)))) continue;
    const decls: string[] = [];
    for (const d of bodyText.split(";")) {
      const idx = d.indexOf(":");
      if (idx === -1) continue;
      const prop = d.slice(0, idx).trim().toLowerCase();
      const val = d.slice(idx + 1).trim();
      if (!CSS_PROPS.has(prop)) continue;
      if (!/^[A-Za-z0-9#%.,()\s!"'_+-]*$/.test(val) || /url\(|expression|javascript|image-set|attr\(|var\(/i.test(val)) continue;
      decls.push(`${prop}:${val}`);
    }
    if (decls.length > 0) rules.push(`${selectors.join(",")}{${decls.join(";")}}`);
  }
  return rules.join("\n");
}

/**
 * Standalone SVG file text for "Export SVG": the sanitized markup with the filtered stylesheet embedded.
 * The CSS contains no '<' (sanitizeCss rejects it), so it cannot close the style element early.
 */
export function buildExportSvg(clean: SanitizedSvg): string {
  if (clean.svg === "") return "";
  if (clean.css === "") return clean.svg;
  const close = clean.svg.indexOf(">");
  if (close === -1 || clean.svg[close - 1] === "/") return clean.svg;
  return `${clean.svg.slice(0, close + 1)}<style>${clean.css}</style>${clean.svg.slice(close + 1)}`;
}
