import { getModuleInfo } from "@audit/shared";

/** "Secrets & Credentials" for "06"; falls back to "Module 06" for ids the registry does not know. */
export function moduleName(moduleId: string): string {
  return getModuleInfo(moduleId)?.name ?? `Module ${moduleId}`;
}

/** "file:line", just the file, or "No file location". */
export function locationText(filePath: string | null, line: number | null): string {
  if (!filePath) return "No file location";
  return line !== null && line > 0 ? `${filePath}:${line}` : filePath;
}
