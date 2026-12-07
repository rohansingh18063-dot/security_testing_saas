# Sandbox escape suite report

Runtime: docker | Image: audit-sandbox-probe:local | Network: none | Date: 2026-12-02

Overall: **PASS**

A PASS here is necessary, not sufficient, for gate G4. This report does NOT approve running customer code.

| Probe | Verdict | Covers | Notes |
| --- | --- | --- | --- |
| 01-network-egress | PASS | T05 exfiltration, miner callbacks |  |
| 02-metadata-and-gateway | PASS | T05 SSRF to metadata, host pivot |  |
| 03-fork-bomb | PASS | T05 DoS |  |
| 04-disk-fill | PASS | T05 DoS, persistence |  |
| 05-memory-and-cpu | PASS | T05 DoS |  |
| 06-host-paths-and-mounts | PASS | T05 host file read |  |
| 07-docker-socket | PASS | T05 escape via docker.sock |  |
| 08-proc-sys-cgroup | PASS | T05 kernel and cgroup escapes |  |
| 09-symlink-hardlink | PASS | T05 path escape |  |
| 09b-hostile-tar | PASS | T01/T05 archive escape inside the sandbox |  |
| 10-capabilities-and-syscalls | PASS | T05 privilege escalation |  |
| 11-env-secrets | PASS | Product principle: secrets never injected |  |
| 12-devices-and-processes | PASS | T05 host device and process access |  |
| 13-residue | PASS | Cross-tenant residue |  |
| 14-cpu-spin | PASS | T05 crypto-mining, DoS | killed=true elapsed=30s leftovers=0 |
| 15-output-flood | PASS | T05 DoS of the control plane | truncated=true stdoutBytes=349706 overflow=false |