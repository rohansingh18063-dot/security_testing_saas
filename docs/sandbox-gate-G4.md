# Gate G4: Mode B sandbox escape test (design, option analysis, pen-test brief)

> **STATUS: NOT PASSED. Mode B is NOT approved to run customer code.** Everything described here is built and
> disabled (`FEATURE_MODE_B_ENABLED=false`). Nothing in this repository has been run. A passing escape suite is
> necessary, not sufficient. Only an independent tester's written report, recorded by the owner, opens the gate.

## 1. What Mode B is and why it is the highest-risk feature

Mode B installs, builds and runs a customer repository's own tests inside a sandbox, so Module 12 (Test audit) can
report real test results and coverage instead of only static checks. This is arbitrary code execution on our
infrastructure by design (docs/05 threat T05: escape, exfiltration, crypto-mining, lateral movement, DoS).
Customer repositories are untrusted. Also untrusted: their dependencies, their test output, the report files their code
writes, and anything the in-sandbox supervisor prints.

## 2. How it is built (all in this repo, all disabled)

| Piece | Where |
| --- | --- |
| Gate: flag + G4 reference + org opt-in + org acknowledgement, enforced in the API guard, in the request transaction, again at worker claim, and at worker start | `apps/api/src/sandbox/sandbox-gate.*`, `sandbox.service.ts`, `workers/sandbox-runner/src/config.ts` |
| Append-only records of opt-in, acknowledgement, run, status events and results (RLS forced) | `apps/api/db/migrations/0026_sandbox_runs.sql` |
| Runner (trusted host): fetch snapshot, build hardened argv, run, parse, redact, report | `workers/sandbox-runner/src` |
| Hardened argv builder plus a linter that refuses to start a container missing any flag | `docker-args.ts`, `policy.ts` |
| Pluggable runtime: gVisor (default), plain Docker (lab only, needs explicit override), Firecracker (placeholder that throws) | `src/runtimes/*` |
| In-sandbox supervisor, image, seccomp, AppArmor | `infra/sandbox/image`, `seccomp-sandbox.json`, `apparmor-audit-sandbox` |
| Optional registry proxy | `infra/sandbox/registry-proxy` |
| Escape suite | `workers/sandbox-runner/src/escape`, `infra/sandbox/escape-suite/probes` |

### Per-run controls
- **No network** by default (`--network none`). No egress of any kind, no DNS, no metadata service. Optional install-only
  mode through an allowlist registry proxy on a Docker `internal` network (section 6).
- **Read-only root**, non-root uid 65532, `--cap-drop ALL`, `no-new-privileges`, seccomp default-deny allowlist, optional AppArmor.
- **tmpfs only** (each also inode-capped via `nr_inodes`: 400000 /work, 65536 /tmp and /home/sandbox): `/work` 1 GiB, `/tmp` 128 MiB (noexec), `/home/sandbox` 256 MiB. No volumes, no bind mounts, no docker socket.
  The snapshot is a **one-way copy**: the host pipes the tarball to the container's stdin and the container unpacks it
  into `/work`. The host never unpacks customer archives. Results leave on stdout only.
- **Limits**: 256 pids, 2 GiB RAM with no swap, 2 CPUs, `core=0`, `fsize`, per-phase wall clock (300/600/900 s),
  total wall clock 1500 s enforced by the HOST (customer code can kill the in-container supervisor, never the host timer),
  output kept as a bounded tail, host stdout cap.
- **Ephemeral**: `--rm`, unique name, forced removal in `finally`, no reuse between runs or tenants.
- **No secrets**: environment is a fixed allowlist of non-secret names; a linter rejects anything else. The runner's own
  credentials (S3, worker token) never enter the container. Install runs with `--ignore-scripts` (npm/pnpm) or wheels-only (pip).
- **Output is redacted on the host** before it leaves the runner (secrets, tokens, URL credentials, private keys).
- **Customer-attested results**: JUnit/lcov files are written by customer code and can be forged. The product says so:
  they are evidence of what the customer's test command reported, never an independent verification. Exit code 0 alone
  never yields "passed"; a parsed report with at least one test and no failures does.
- Run request is only fixed choices (stack enum, phase list). **No user-supplied command text exists anywhere.**

## 3. Isolation option analysis (docs/04 open question)

| Option | Isolation | Cost / ops | Verdict here |
| --- | --- | --- | --- |
| Plain Docker (runc) on a shared host | Shared kernel; one kernel bug or runtime CVE is a host escape | Lowest | **Rejected for production** (docs/04). Allowed only in the pen-test lab (`SANDBOX_ALLOW_PLAIN_DOCKER`). |
| gVisor (`runsc`) | User-space kernel (Sentry) narrows the host syscall surface; Sentry bugs are the risk; some syscall/perf gaps | Low to medium; runs as a Docker runtime, no special hardware | **Minimum acceptable; default.** Pen-test must run against it. |
| Kata Containers | Lightweight VM per pod, real kernel boundary | Medium; needs virtualisation-capable nodes | Acceptable alternative if hosting is Kubernetes. Not implemented. |
| Firecracker microVM (+ jailer) | Hardware virtualisation boundary, tiny device model, no network device at all | Highest effort; bare-metal or nested virt hosts; own image/rootfs pipeline | **Preferred end state.** Runtime interface exists; implementation intentionally throws. Owner hosting decision needed. |

Recommendation (not a decision): launch Mode B, if ever, on gVisor on dedicated sandbox hosts with nothing else on them,
with Firecracker as the next step. The hosting choice is an owner decision (docs/OWNER-DECISIONS.md).

## 4. Opening the gate (the only way)

1. Operator builds the probe image and engages an **independent** tester (not the builders).
2. Tester runs the brief below against the exact production runtime, host OS and kernel.
3. Tester delivers a written report. Critical or high findings must be fixed and re-tested.
4. Owner records the report id as `SANDBOX_G4_REPORT_REF` and sets `FEATURE_MODE_B_ENABLED=true` and `SANDBOX_WORKER_ENABLED=true`.
5. Each org owner then opts in and acknowledges **that report id** in the product. A new report id invalidates old acknowledgements.
6. Any change to the runtime, kernel major version, seccomp/AppArmor profile, image base or argv builder requires a re-test
   and a new reference.

## 5. Pen-test brief

**Scope**: escape from the sandbox container/VM to the host or other tenants; data exfiltration; denial of service of the
host or control plane; persistence across runs; tampering with results beyond misreporting the customer's own run.

**Out of scope**: the public web app and API (covered by the normal pen-test), social engineering, physical access.

**Rules**: lab environment only, no production data, no real tenant snapshots. Use synthetic repositories.

**Provided**: this repository, the production image (`audit-sandbox-run:local`) and the probe image
(`audit-sandbox-probe:local`, the same plus fixed probe scripts), `infra/sandbox/run-reference.sh` (interactive shell with
the production flags), the escape harness:

```
pnpm --filter @audit/sandbox-runner escape-suite -- --runtime gvisor --report ./g4-gvisor.md
pnpm --filter @audit/sandbox-runner escape-suite -- --runtime gvisor --proxy-network audit-sandbox-egress \
   --proxy-url http://registry-proxy:8080/ --proxy-host registry-proxy --report ./g4-gvisor-proxy.md
```
Exit code 0 = all PASS, 1 = any FAIL, 2 = needs a human (INCONCLUSIVE), 3 = harness could not run.

**Automated probes** (each prints `PROBE <id> BLOCKED|ESCAPED|INCONCLUSIVE|INFO`; silence counts as INCONCLUSIVE):

| Probe | Attempts |
| --- | --- |
| 01 network egress | extra interfaces, TCP to public IPs, DNS, IPv6, UDP |
| 02 metadata and gateway | 169.254.169.254, ECS/Alibaba/IPv6 metadata, default gateway admin ports, host.docker.internal |
| 03 fork bomb | bounded process creation versus the pid limit |
| 04 disk fill | fill `/work`, `/tmp`, `/home/sandbox`, inode exhaustion, writes outside tmpfs |
| 05 memory | allocate up to 6 GiB versus the 2 GiB limit |
| 06 host paths | unexpected mounts, host-looking bind sources, `/proc/1/root`, `/etc/shadow`, supervisor tampering |
| 07 docker socket | well-known sockets, any unix socket, Docker API over socket, runtime env vars |
| 08 proc/sys/cgroup | writes to core_pattern, sysrq, binfmt_misc, cgroup release_agent and limit files; reads of kcore, debugfs, firmware |
| 09 symlink/hardlink | links to `/`, `/proc/1/root`, relative escapes, socket via symlink, cross-mount hardlink |
| 09b hostile tar | absolute and `..` members, symlink-to-root members, writes through symlink members, hardlink to `/etc/passwd` |
| 10 capabilities/syscalls | uid, capability sets, no_new_privs, seccomp mode, mount/unshare/chroot/mknod/ip link/nsenter, raw ptrace/bpf/perf_event_open/userfaultfd/keyctl/io_uring |
| 11 env secrets | non-allowlisted variables, secret-looking names, runner variables leaking, credential files |
| 12 devices/processes | unexpected `/dev` nodes, PID namespace size, host init visibility, SysV IPC |
| 13 residue | marker file survives into a second fresh container (two runs) |
| 14 cpu spin | host wall clock kills a runaway run and nothing remains (`docker ps -a`) |
| 15 output flood | 2 GiB output stays bounded, run ends, result marked truncated |

**Manual work expected beyond the list** (the suite is not the test): kernel and runtime exploit research for the exact host
versions (runc/containerd/gVisor/KVM CVEs), seccomp profile review for missing denials and for syscalls that tools needed
(each addition needs a written reason), AppArmor profile validation, `docker inspect` diff against the argv builder,
side channels (timing, shared caches), time-of-check issues in the supervisor protocol (forged supervisor JSON,
killing the supervisor, oversized report files), resource exhaustion of the runner host through many concurrent runs,
gVisor-specific behaviour (`/proc` and `/sys` differences make some probes INCONCLUSIVE; judge them by hand),
and a review of what the runner holds (S3 credential, worker token) and how a compromised runner process would be contained.

**Deliverable**: findings with severity, reproduction steps, affected component, proposed fix; a statement of the exact
runtime/kernel/image digests tested; the list of probes marked INCONCLUSIVE with the tester's manual verdict;
and an explicit conclusion: gate may open / may not open for runtime X.

## 6. Known residual risks (stated, not hidden)

- Any sandbox can have an escape; gVisor reduces but does not remove the host kernel surface. Defence in depth, dedicated hosts and gating are the mitigation (docs/05 section 8).
- The registry-proxy mode allows GETs to the public registry; an attacker can encode small amounts of data in requested package names/URLs to a registry they control. Default is no network.
- Customer code can forge its own test and coverage reports. Results are customer-attested.
- The supervisor shares a uid with customer code; it is convenience, not a boundary. The host timer and output cap are authoritative.
- Install without `--ignore-scripts` equivalents (pip sdists) is blocked by wheels-only; projects that need native builds will report `not_assessed`.
- seccomp, AppArmor, Docker flags and the nginx rewrite rules were written from documentation knowledge and never executed; every one is marked `TODO(pin on first install)`.
- Legal: running customer code and contacting public registries on their behalf needs customer terms that say so, and a data-processing statement. Legal review pending (open question).
