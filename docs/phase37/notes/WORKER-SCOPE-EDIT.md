# WorkerScope: the ONE consolidated edit (ai, sandbox, remediation, live)

File: `apps/api/src/worker-auth/worker-token.ts` (live file, not staged). Apply this once during merge; every builder note that says "add scope X" refers here and must NOT be applied separately.

## 1. Replace the scope union with a single list (removes the three hand-written allow-lists)
```ts
export const WORKER_SCOPES = ['detect', 'audit', 'delete', 'github', 'ai', 'sandbox', 'remediation', 'live'] as const;
export type WorkerScope = (typeof WORKER_SCOPES)[number];
const isScope = (s: unknown): s is WorkerScope => typeof s === 'string' && (WORKER_SCOPES as readonly string[]).includes(s);
```
## 2. The three checks
- `signWorkerToken`: replace the four-way `!==` chain with `if (!isScope(payload.scope)) throw new Error('invalid scope');`
- `verifyWorkerToken`: replace `(d.scope !== 'detect' && ... )` with `!isScope(d.scope)`.
- the union itself (step 1).

## 3. New optional payload field (4a, `sandbox` scope)
- `WorkerTokenPayload.sandboxRunId?: string`; validate with `UUID_RE` in sign and verify (same pattern as `projectId`), copy to `body` and to `out`.
- `sign`: `if (payload.scope === 'sandbox' && payload.sandboxRunId === undefined) throw new Error('sandbox tokens need a sandboxRunId');`

## 4. Token shapes per scope
| Scope | Owner | Payload |
|---|---|---|
| `ai` | 3a/3c | `{ orgId, scope:'ai', auditId }` (auditId recommended; internal controller checks it equals `:auditId`) |
| `sandbox` | 4a | `{ orgId, scope:'sandbox', sandboxRunId }` |
| `remediation` | 4b | `{ orgId, scope:'remediation', snapshotId }` (checked against the patch's `snapshot_id`). NOT `sandbox`: the 4b controller must use `@WorkerScope('remediation')`; remove the `'sandbox' as never` cast in 4b notes. |
| `live` | 5a | `{ orgId, scope:'live' }` (org-bound only; lease id travels in the body) |

## 5. Tests
Add to `worker-token.spec.ts`: each new scope round-trips; a token for scope A fails `verifyWorkerToken(..., {scope:B})` with `wrong scope`; `sandbox` without `sandboxRunId` is refused at sign time; unknown scope refused.

## 6. Builder notes that now only reference this file
3a (step 3), 3c, 4a, 4b, 5a. Do not apply their scope text separately.
