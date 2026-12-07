# Fixture lockfiles (module 05)

Trivy resolves exact versions only from lockfiles, so the four npm fixtures carry a
`package-lock.json`:

- `vuln-express-shop`, `safe-express-shop`, `vuln-next-blog`, `safe-next-blog`.

These lockfiles are **minimal and hand-written**: `lockfileVersion` 3, a root entry plus one
`node_modules/<name>` entry per DIRECT dependency and devDependency. They have no `resolved`, no
`integrity`, and no transitive packages, so they are not what `npm install` would generate and
they cannot be installed from. Transitive advisories (for example express's own dependencies) will
not appear.

Versions are the exact versions from each `package.json`. In `safe-next-blog` the manifest uses
ranges (`^15.2.4`); the lockfile pins the range's lower bound (for example `next` 15.2.4).

Caveat: the `safe-*` versions have not been checked against a real vulnerability database. The
first real scan may show that a "safe" version is affected by an advisory. If so, bump that
version in the manifest and lockfile, and do not treat it as a scanner false positive.

The Flask fixtures use `requirements.txt` with pinned `name==version` lines (Trivy reads these),
so they need no extra file.

Ground truth for module 05 in the npm vulnerable fixtures points at `package-lock.json`;
the issues stay `confirmed: false` until a real scan has seen them.
