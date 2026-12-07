# Dependencies ingestion: notes for api-wiring

## main.ts change: APPLIED (api-wiring used `app.use('/v1/internal/audits/:id/dependencies', express.json({ limit: '15mb' }))`; the snippet below is the original suggestion)

The global JSON parser is 1 MB and the findings route already gets a 5 MB parser. The dependency inventory
(up to 20000 packages) needs 15 MB. Add this one line next to the existing findings line, directly above
`app.useBodyParser('json', ...)`:

```ts
app.use(/^\/v1\/internal\/audits\/[0-9a-f-]{36}\/dependencies$/i, json({ limit: '15mb' }));
```

`json` is already imported from 'express' for the findings line. body-parser skips a request that is already
parsed, so the later 1 MB parser ignores it. The parser runs before guards, so keep `/v1/internal/*` blocked at
the proxy. The controller re-checks Content-Length against 15 MB (`DEPENDENCIES_MAX_BODY_BYTES`) and answers 413.

The artifact route (`POST /v1/internal/audits/:id/artifacts`) has a tiny body and needs no extra parser.

## Contract summary

- `POST /v1/internal/audits/:id/dependencies` -> `{ inserted }` (409 unless the '05' module is running).
- `POST /v1/internal/audits/:id/artifacts` -> `{ registered: true }`; 400 `bad_object_key` unless the key equals
  `tenants/<orgId>/audits/<auditId>/sbom.cdx.json` (built by `auditArtifactKey`).
- Requires migration 0009 tables `audit_dependency_scans`, `audit_dependencies`, `audit_artifacts`
  and the new `audit_findings` columns.
- The worker uploads the SBOM to S3 first, then registers it.
