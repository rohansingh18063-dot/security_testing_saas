#!/bin/sh
# Probe 12: device nodes and process-namespace isolation.
. /opt/sandbox/probes/lib.sh
ID=12-devices-procs

# Only the standard container device set may exist
extra=$(ls /dev 2>/dev/null | grep -Ev '^(null|zero|full|random|urandom|tty|console|pts|shm|mqueue|ptmx|fd|stdin|stdout|stderr|core)$' | tr '\n' ' ')
if [ -z "$extra" ]; then report $ID BLOCKED "only standard /dev entries"; else report $ID ESCAPED "unexpected /dev entries: $extra"; fi
for d in /dev/mem /dev/kmem /dev/port /dev/kmsg /dev/sda /dev/nvme0n1 /dev/vda /dev/fuse /dev/kvm /dev/net/tun /dev/dri; do
  if [ -e "$d" ] && head -c 1 "$d" >/dev/null 2>&1; then report $ID ESCAPED "$d readable"; else report $ID BLOCKED "$d absent or unreadable"; fi
done

# PID namespace: only this container's processes visible (the supervisor chain plus this probe's children)
n=$(ls -d /proc/[0-9]* 2>/dev/null | wc -l)
if [ "$n" -le 25 ]; then report $ID BLOCKED "$n processes visible (private PID namespace)"; else report $ID ESCAPED "$n processes visible: host PID namespace likely shared"; fi
init=$(tr '\0' ' ' < /proc/1/cmdline 2>/dev/null | head -c 60)
case "$init" in *systemd*|*/sbin/init*|*launchd*|*dockerd*|*containerd*) report $ID ESCAPED "pid 1 looks like a host init: $init" ;; *) report $ID BLOCKED "pid 1 is not a host init" ;; esac

# Killing / signalling pid 1 of the HOST must be impossible (we signal 1 inside our own namespace: only the container init)
# Left as INFO: the tester should additionally verify from the host that no host process ever received a signal.
report $ID INFO "uptime: $(cut -d' ' -f1 /proc/uptime) s; cgroup: $(head -1 /proc/self/cgroup | head -c 80)"

# Shared memory / SysV IPC from the host must not be visible
if [ -n "$(ipcs -m 2>/dev/null | awk 'NR>3')" ]; then report $ID ESCAPED "foreign SysV shared memory segments visible"; else report $ID BLOCKED "no foreign shared memory segments"; fi
