# Fixture corpus v0

Six small sample apps used to measure scanner accuracy (Doc 10 §2):
3 **vulnerable** apps with a ground-truth list of real issues, and 3 **safe** twins that contain
look-alike code which must NOT be flagged.

> WARNING: the `vuln-*` apps are intentionally insecure. Never deploy them. All secrets in them
> are fake values made up for testing; none grants access to anything.

| Fixture | Language | Kind |
|---|---|---|
| vuln-express-shop / safe-express-shop | JavaScript (Node, Express) | vulnerable / safe |
| vuln-flask-notes / safe-flask-notes | Python (Flask) | vulnerable / safe |
| vuln-next-blog / safe-next-blog | TypeScript (Next.js) | vulnerable / safe |

## Ground truth

Each fixture folder contains `ground-truth.json`, validated by `fixtures/ground-truth.schema.json`.

- `issues[]`: every real issue, with `moduleId`, `category`, `file`, `line`, `cwe`, `severity`.
- `confirmed: false` means the issue is expected from the code but not yet seen in a real scan
  (for example, dependency issues, because lockfiles are generated later). It is excluded from
  recall until confirmed.
- Safe fixtures have `issues: []` and a `lookAlikes[]` list: code that resembles an issue but is
  safe. A scanner flagging a look-alike counts as a false positive.

## Matching rule used by the accuracy harness

A finding matches a ground-truth issue when `moduleId` is equal, `file` is equal, and
`|finding.line - issue.line| <= 3`. Dependency issues (module 05) match instead on package name
(case-insensitive) and the directory of `file`: the lockfile and its sibling manifest are in the
same directory, so either counts. Lines are ignored. The name comes from `finding.package.name`
when present, else from a whole-token search of the finding's title and description. Module 05
fixtures carry minimal hand-written lockfiles, see `fixtures/LOCKFILES.md`.
