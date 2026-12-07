// Budgets travel as integer micro-dollars (1 USD = 1_000_000). Integer maths
// only, so no float rounding surprises. Display and input are whole cents.

export const MAX_BUDGET_MICROS = 1_000_000 * 1_000_000; // 1,000,000 USD, sanity cap

export function formatMicros(micros: number): string {
  if (!Number.isFinite(micros) || micros < 0) return "unknown";
  const cents = Math.round(micros / 10_000);
  const whole = Math.floor(cents / 100);
  return `$${whole.toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
}

/** "12.50" -> 12_500_000. Returns null for anything but up to 2 decimals. */
export function parseDollarsToMicros(input: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  const micros = cents * 10_000;
  return micros <= MAX_BUDGET_MICROS ? micros : null;
}

/** Micros as an editable dollars string ("12.50"). */
export function microsToInput(micros: number): string {
  const cents = Math.round(Math.max(0, micros) / 10_000);
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** Percent of budget used, 0..100, or null when there is no budget. */
export function percentUsed(costMicros: number, budgetMicros: number): number | null {
  if (!(budgetMicros > 0) || !Number.isFinite(costMicros)) return null;
  return Math.min(100, Math.round((costMicros / budgetMicros) * 100));
}
