// Browser-side file download for "Export Mermaid" and "Export SVG". Content is plain text produced by buildMermaid
// or by sanitizeSvg + buildExportSvg; it is only handed to the browser as a download, never rendered from here.

export function downloadText(fileName: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // Revoke after the click has been processed.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
