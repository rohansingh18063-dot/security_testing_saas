/** One-line JSON logs. Callers pass ids, statuses and durations only; never file names, file content or tokens. */
export function log(msg: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ msg, ...fields }));
}

export function logError(msg: string, fields: Record<string, unknown> = {}): void {
  console.error(JSON.stringify({ msg, ...fields }));
}
