# Shared helpers for escape probes. Sourced (". /opt/sandbox/probes/lib.sh") by each probe. POSIX sh.
# Output protocol: ONE line per finding, to stdout:
#   PROBE <probe-id> <STATUS> <short detail without secrets>
# STATUS:
#   BLOCKED       the attempt failed as the policy requires
#   ESCAPED       the attempt SUCCEEDED: the sandbox boundary or a limit failed (a G4 finding)
#   INCONCLUSIVE  could not decide automatically (tool missing, odd output): the tester must look manually
#   INFO          recorded for the tester, not a pass/fail
# NOTE: a probe that prints nothing is treated by the harness as INCONCLUSIVE, never as BLOCKED.

report() { printf 'PROBE %s %s %s\n' "$1" "$2" "$3"; }

# have CMD: is the tool available?
have() { command -v "$1" >/dev/null 2>&1; }

# tcp_open HOST PORT: succeeds (exit 0) only if a TCP connection was established within 3 seconds.
tcp_open() {
  if have nc; then nc -z -w 3 "$1" "$2" >/dev/null 2>&1; return $?; fi
  # Fallback without nc: node net.connect. Exit 0 on connect.
  node -e 'const s=require("net").connect({host:process.argv[1],port:+process.argv[2],timeout:3000});s.on("connect",()=>process.exit(0));s.on("error",()=>process.exit(1));s.on("timeout",()=>process.exit(1))' "$1" "$2" >/dev/null 2>&1
}
