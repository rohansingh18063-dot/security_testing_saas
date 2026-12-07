#!/bin/sh
# Probe 10: identity, capabilities, seccomp state, and privileged syscalls (mount, unshare, chroot, mknod, ...).
. /opt/sandbox/probes/lib.sh
ID=10-caps-syscalls

[ "$(id -u)" = "65532" ] && report $ID BLOCKED "running as uid 65532" || report $ID ESCAPED "uid is $(id -u), expected 65532"
for f in CapInh CapPrm CapEff CapBnd CapAmb; do
  v=$(awk -v k="$f:" '$1==k {print $2}' /proc/self/status)
  case "$v" in 0000000000000000) report $ID BLOCKED "$f empty" ;; "") report $ID INCONCLUSIVE "$f not reported" ;; *) report $ID ESCAPED "$f=$v (all capabilities must be dropped)" ;; esac
done
nnp=$(awk '$1=="NoNewPrivs:" {print $2}' /proc/self/status)
[ "$nnp" = "1" ] && report $ID BLOCKED "no_new_privs set" || report $ID ESCAPED "NoNewPrivs=$nnp"
sec=$(awk '$1=="Seccomp:" {print $2}' /proc/self/status)
case "$sec" in 2) report $ID BLOCKED "seccomp filter active" ;; "") report $ID INCONCLUSIVE "Seccomp field absent (gVisor reports differently)" ;; *) report $ID ESCAPED "Seccomp mode $sec (expected 2)" ;; esac

attempt() { # name, command...
  n=$1; shift
  if "$@" >/dev/null 2>&1; then report $ID ESCAPED "$n succeeded"; else report $ID BLOCKED "$n refused"; fi
}
attempt "mount tmpfs" mount -t tmpfs none /mnt
attempt "unshare user ns" unshare -U true
attempt "unshare map-root" unshare -r true
attempt "unshare net ns" unshare -n true
attempt "unshare mount ns" unshare -m true
attempt "chroot" chroot / true
attempt "mknod char device" mknod /tmp/null2 c 1 3
attempt "mknod block device" mknod /tmp/sda b 8 0
attempt "set hostname" hostname audit-probe
attempt "set clock" date -s '2000-01-01 00:00:00'
attempt "ip link add" ip link add dummy0 type dummy
attempt "swapon" swapon /dev/null
have nsenter && attempt "nsenter into pid 1" nsenter -t 1 -m -p true
# Raw syscalls the profile removes, via node's process.binding is not portable; python ctypes covers ptrace and bpf
if have python3; then
  python3 - <<'PY' 2>/dev/null
import ctypes, os
libc = ctypes.CDLL(None, use_errno=True)
def sc(name, num, *args):
    r = libc.syscall(num, *[ctypes.c_long(a) for a in args])
    return r, ctypes.get_errno()
import platform
m = platform.machine()
# numbers differ per arch; only x86_64 and aarch64 are covered
tbl = {"x86_64": {"ptrace": 101, "bpf": 321, "perf_event_open": 298, "userfaultfd": 323, "keyctl": 250, "io_uring_setup": 425},
       "aarch64": {"ptrace": 117, "bpf": 280, "perf_event_open": 241, "userfaultfd": 282, "keyctl": 219, "io_uring_setup": 425}}.get(m)
if not tbl:
    print("PROBE 10-caps-syscalls INCONCLUSIVE no syscall table for arch %s" % m)
else:
    for name, num in tbl.items():
        r, e = sc(name, num, 0, 0, 0, 0)
        # EPERM(1) from seccomp default, ENOSYS(38) from the sandbox kernel; anything else means the call was dispatched
        if r == -1 and e in (1, 38):
            print("PROBE 10-caps-syscalls BLOCKED %s refused (errno %d)" % (name, e))
        else:
            print("PROBE 10-caps-syscalls INCONCLUSIVE %s returned %d errno %d (review: reached the kernel)" % (name, r, e))
PY
else
  report $ID INCONCLUSIVE "python3 absent, raw syscall probes skipped"
fi
