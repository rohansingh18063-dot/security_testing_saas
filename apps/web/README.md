# @audit/web

Next.js 15 (app router) + TypeScript + Tailwind skeleton.

**UI source of truth:** the mockups published earlier are the visual reference; behaviour and rules come from `docs/09-ui-ux-and-dashboard-specification.md`. Key rules: no demo or seeded data (empty states are real), five outcome states always icon + text + colour, qualified language ("No issues found in assessed scope").

Status: skeleton only (Sprint 0). Not yet installed or run.

Notes
- CSP in `next.config.mjs` is strict (no inline scripts). A nonce middleware is needed for production Next.js hydration (see comment there).
- Fonts (Inter, Space Grotesk) must be self-hosted to satisfy CSP.
- `NEXT_PUBLIC_API_URL` points at the API (default `http://localhost:4000`).
