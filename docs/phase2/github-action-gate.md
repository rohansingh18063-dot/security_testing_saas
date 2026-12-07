# GitHub Action / CLI gate: scoping note (not built)

Status: intentionally NOT built in Phase 2.

## Why it is held back
docs/13 section 1, Question 7 asks whether shipping a downloadable Action or CLI that runs in a customer pipeline, and can fail their build, changes our position under the EU Cyber Resilience Act (CRA): a distributed "product with digital elements" may carry manufacturer obligations that a hosted service does not. Counsel must answer that question first. Until then the SARIF export (`GET /v1/audits/:id/sarif`) is the only integration surface: a customer can import the file into their own code-scanning tool. We distribute no code that runs on their side.

## Intended design (for after counsel signs off)
- A thin client with no scanning logic. It calls the existing API with an API token (a new token type with a read/trigger scope, not a session), starts an audit for the commit under test, polls until a terminal state, then downloads SARIF.
- The gate rule is explicit and configured by the customer: fail on new findings at or above a chosen severity compared with the baseline audit (uses suppressions and baseline from workstream D). The default is report-only (never fail).
- The five outcome states stay distinct. A run where modules were not assessed or errored must say so and must never be reported as "secure". Wording: "no issues found in assessed scope".
- Fork pull requests: no secrets are exposed; the client refuses to run when the token is not available instead of silently passing.
- The client prints counts and finding ids only, never evidence; SARIF already omits it.
- Network: outbound HTTPS to our API only. Versioned, signed releases; customers are advised to pin the action by commit.

## Open items
- Token type and scopes (needs its own security review).
- Rate limits and per-org concurrency for CI-triggered audits.
- Whether the CRA answer requires a vulnerability-handling and support-period commitment for the client.
