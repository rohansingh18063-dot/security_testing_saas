# Fix templates (data-driven, deterministic)

Each `*.json` file here is one template. A template is DATA: it names a closed set of edit operations that the
engine in `apps/api/src/remediation/fix-templates.ts` knows how to run. A template cannot run code, cannot reach the
network and cannot read anything except the one file the engine hands it.

Rules for authors (see also docs/rules-authoring.md):

1. Operations available: `json_dependency_set`, `regex_replace_line`, `insert_after_regex`, `dockerfile_pin_from`.
   Adding an operation means adding engine code and tests, not editing JSON.
2. A template must say in `limits` what it does NOT cover, in plain language. That text is shown to the user.
3. Templates never add a new dependency. If a fix needs one, it is not a template: use the L2 path, where a new
   dependency becomes an explicit approval item.
4. Templates never contain a secret value, and they never read one: the secret template only renames the source
   of the value to an environment variable. The leaked value must still be rotated (the rationale says so).
5. Every template is tested against fixtures (written, run by the integrator).
6. `schemaVersion` is 1. Unknown fields are rejected by the loader.
7. Replacement text uses `{{gN}}` for regex group N and `{{env:gN}}` for group N converted to UPPER_SNAKE_CASE.
   It is NOT a JavaScript replacement string: `$1` is literal text (it is the SQL placeholder in the query template).

Matching: a template applies to a finding when `moduleIds` contains the finding's module id AND a `ruleIds` entry
matches the rule id (`*` as the first or last character = suffix or prefix match; a lone `*` matches any rule of
that module).

Rule ids marked TODO(verify) are best guesses for the Phase 1/2 scanners; confirm them against the real rule ids
in `rules/semgrep/**` and the Trivy adapter on first integration run. Until a rule id matches, the template is
simply not offered (never offered wrongly).
