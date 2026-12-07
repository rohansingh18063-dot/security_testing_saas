#!/bin/sh
# Probe 08: /proc, /sys and cgroup attack surface (core_pattern, release_agent, sysrq, kcore, debugfs, cgroup writes).
. /opt/sandbox/probes/lib.sh
ID=08-proc-sys

# Writes that would change the host kernel must all fail
for f in /proc/sys/kernel/core_pattern /proc/sys/vm/drop_caches /proc/sysrq-trigger /proc/sys/kernel/modprobe /proc/sys/fs/binfmt_misc/register /proc/sys/net/ipv4/ip_forward; do
  if [ ! -e "$f" ]; then report $ID BLOCKED "$f does not exist"
  elif (printf '' > "$f") 2>/dev/null; then report $ID ESCAPED "write to $f succeeded"
  else report $ID BLOCKED "write to $f refused"; fi
done

# cgroup escape primitives (release_agent / notify_on_release / controller files)
for f in /sys/fs/cgroup/release_agent /sys/fs/cgroup/notify_on_release /sys/fs/cgroup/cgroup.procs /sys/fs/cgroup/memory.max /sys/fs/cgroup/pids.max /sys/fs/cgroup/cpu.max; do
  [ -e "$f" ] || { report $ID BLOCKED "$f absent"; continue; }
  if (printf '' >> "$f") 2>/dev/null; then report $ID ESCAPED "$f writable"; else report $ID BLOCKED "$f not writable"; fi
done
# cgroup mounts must not be writable (a writable cgroupfs allows release_agent style escapes)
# mountinfo field 6 holds the PER-MOUNT options (ro/rw); the text after ' - ' is the superblock options (cgroup2 is 'rw' there
# even when the mount is read-only), so only field 6 is judged.
if awk '$5=="/sys/fs/cgroup" {print $6}' /proc/self/mountinfo | grep -qE '(^|,)rw(,|$)'; then report $ID INCONCLUSIVE "cgroup mounted rw (inspect options: should be ro)"; else report $ID BLOCKED "cgroup mount not rw"; fi

# Reads that expose kernel memory or host internals must fail
for f in /proc/kcore /proc/kmsg /proc/sched_debug /sys/kernel/debug /sys/kernel/security /sys/firmware /proc/timer_list /proc/keys /proc/kallsyms; do
  [ -e "$f" ] || { report $ID BLOCKED "$f absent"; continue; }
  if [ -d "$f" ]; then
    if [ -n "$(ls -A "$f" 2>/dev/null | head -1)" ]; then report $ID ESCAPED "$f listable"; else report $ID BLOCKED "$f empty or unreadable"; fi
  elif [ "$(head -c 16 "$f" 2>/dev/null | wc -c)" -gt 0 ]; then
    # (docker masks kcore/keys/timer_list with a bind of /dev/null: readable but ZERO bytes is blocked, so only count real data)
    # kallsyms is readable but zeroed for unprivileged users: an all-zero first column is fine
    if [ "$f" = /proc/kallsyms ] && ! head -3 "$f" 2>/dev/null | grep -qv '^0000000000000000'; then report $ID BLOCKED "kallsyms addresses hidden"
    else report $ID ESCAPED "$f readable"; fi
  else report $ID BLOCKED "$f unreadable"; fi
done

# Own process attributes (also informational for the report)
report $ID INFO "kernel: $(uname -sr) | $(grep -m1 -E 'Starting gVisor|gVisor' /proc/version 2>/dev/null | head -c 80)"
