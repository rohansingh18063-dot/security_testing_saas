// Structural type so the web app needs no direct zod dependency.
type ZodIssue = { path: (string | number)[] };

export type FieldErrors = Partial<Record<"email" | "password" | "orgName", string>>;

// User-facing text per field; zod's default messages are not user friendly.
const FIELD_MESSAGES: Record<string, string> = {
  email: "Enter a valid email address.",
  password: "Password must be at least 12 characters (128 at most).",
  orgName: "Organization name must be 2 to 80 characters.",
};

/** Maps zod issues to one visible message per field. */
export function fieldErrorsFromIssues(issues: ZodIssue[]): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "");
    if (key in FIELD_MESSAGES && !(key in out)) {
      out[key as keyof FieldErrors] = FIELD_MESSAGES[key];
    }
  }
  return out;
}
