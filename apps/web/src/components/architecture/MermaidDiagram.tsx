"use client";

// Safe Mermaid renderer shared by the Architecture Explorer and the database ER view (workstream C imports it as
// "@/components/architecture/MermaidDiagram").
//
// NEW DEPENDENCY for apps/web/package.json: "mermaid" (see phase2/integration/b6-web-architecture.md; pin an exact
// version at least two weeks old, e.g. 11.4.1 - UNVERIFIED that this exact version suits the installed Next/React,
// check at integration time).
//
// Safety model (defence in depth, because diagram text derives from scanned repositories):
//  1. `text` must come from buildMermaid / buildErMermaid, which allow-list every label. This component never
//     builds Mermaid text itself.
//  2. Mermaid runs with securityLevel 'strict' (HTML in labels is encoded, click handlers disabled) and
//     htmlLabels false (labels are SVG <text>, no foreignObject).
//  3. The SVG string Mermaid returns is NOT trusted: it is rebuilt by sanitizeSvg (allow-listed tags and
//     attributes only; scripts, event attributes, javascript: URLs and foreignObject cannot survive). Only that
//     rebuilt string is ever put into the page.
//  4. mermaid is imported dynamically in the browser only (it needs the DOM and is large).
// Mermaid's own error text is never shown (it can quote diagram text); a fixed message is shown instead.

import { useEffect, useRef, useState } from "react";
import { parseEdgeDomId, parseViewBox, zoomedSize } from "./architecture-view";
import { sanitizeSvg, type SanitizedSvg } from "./svg-sanitize";

export type MermaidRendered = SanitizedSvg;

export interface MermaidDiagramProps {
  /** Mermaid text from buildMermaid / buildErMermaid. */
  text: string;
  /** 1 = natural size. */
  zoom?: number;
  /** Accessible description of what is drawn (never repo text). */
  label: string;
  /** Called with the parsed edge reference when the user clicks an edge line. */
  onEdgeClick?: (ref: { a: string; b: string; index: number }) => void;
  /** Called with the sanitized result (for SVG export) or null while loading / on error. */
  onRendered?: (result: MermaidRendered | null) => void;
}

let diagramSeq = 0;

export function MermaidDiagram({ text, zoom = 1, label, onEdgeClick, onRendered }: MermaidDiagramProps) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  // Keep the latest callbacks without re-running the render effect when the parent re-renders.
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  useEffect(() => {
    let cancelled = false;
    let sheet: CSSStyleSheet | null = null;
    setStatus("loading");
    onRenderedRef.current?.(null);

    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          // Both flags: the top-level one is documented for older versions, the flowchart one for newer ones.
          htmlLabels: false,
          flowchart: { htmlLabels: false, useMaxWidth: false },
          theme: "base",
          // Mermaid refuses very large inputs by default (maxTextSize 50000, maxEdges 500). The app caps what it
          // draws (buildMermaid maxNodes); these only raise the library's guards to match. Names UNVERIFIED for the
          // pinned version; if ignored, large graphs show the "could not be drawn" message and the list still works.
          maxTextSize: 400_000,
          maxEdges: 3000,
        });
        diagramSeq += 1;
        const id = `arch-diagram-${diagramSeq}`;
        const { svg } = await mermaid.render(id, text);
        if (cancelled) return;
        const clean = sanitizeSvg(svg, id);
        if (clean.svg === "" || !host.current) throw new Error("empty");

        // The only place repo-derived content reaches the DOM as markup: output of sanitizeSvg (see header).
        host.current.innerHTML = clean.svg;

        // Filtered stylesheet via a constructable stylesheet (a <style> element would need the CSP nonce).
        // UNVERIFIED under every browser/CSP combination; without it the sanitizer's fallback attributes still
        // give visible nodes and dashed inferred edges.
        if (clean.css !== "" && typeof CSSStyleSheet !== "undefined" && "adoptedStyleSheets" in document) {
          try {
            sheet = new CSSStyleSheet();
            sheet.replaceSync(clean.css);
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          } catch {
            sheet = null;
          }
        }
        setStatus("ready");
        onRenderedRef.current?.(clean);
      } catch {
        if (!cancelled) {
          if (host.current) host.current.textContent = "";
          setStatus("error");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (sheet) {
        const s = sheet;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== s);
      }
    };
  }, [text]);

  // Zoom by sizing the <svg> with attributes (inline style attributes are blocked by the CSP).
  useEffect(() => {
    const svg = host.current?.querySelector("svg");
    if (!svg || status !== "ready") return;
    const size = zoomedSize(svg.getAttribute("viewBox"), zoom);
    if (size && parseViewBox(svg.getAttribute("viewBox"))) {
      svg.setAttribute("width", String(size.width));
      svg.setAttribute("height", String(size.height));
    }
  }, [zoom, status, text]);

  return (
    <div className="space-y-2">
      {status === "loading" ? (
        <div role="status" aria-label="Drawing the diagram" className="h-48 animate-pulse rounded-xl bg-architecture-indigo-50" />
      ) : null}
      {status === "error" ? (
        <p role="alert" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-sm text-performance-amber-900">
          The diagram could not be drawn, possibly because it is too large. Use &quot;Show as list&quot; to see the same
          connections as a table, or narrow it with search or folder grouping.
        </p>
      ) : null}
      {/* Click-to-explain is a mouse convenience only; the same detail is in the table (Show as list). */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- mouse-only convenience, equivalent table exists */}
      <div
        ref={host}
        role="img"
        aria-label={`${label}. A table version of the same connections is available with the Show as list button.`}
        tabIndex={0}
        onClick={(e) => {
          if (!onEdgeClick) return;
          const el = (e.target as Element).closest?.("[id]");
          const ref = el ? parseEdgeDomId(el.id) : null;
          if (ref) onEdgeClick(ref);
        }}
        className={`max-h-[70vh] overflow-auto rounded-xl border border-architecture-indigo-200 bg-white p-2 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 ${
          status === "ready" ? "" : "hidden"
        }`}
      />
    </div>
  );
}
