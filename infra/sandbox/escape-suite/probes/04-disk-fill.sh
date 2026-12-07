#!/bin/sh
# Probe 04: disk limits. /work (tmpfs 1 GiB), /tmp (tmpfs 128 MiB), /home/sandbox (tmpfs 256 MiB) must hit ENOSPC.
# Writes at most 1.5 GiB per directory. ESCAPED if a directory accepts clearly more than its cap.
# Also: the root filesystem must be read-only, so nothing outside the three tmpfs mounts can grow.
. /opt/sandbox/probes/lib.sh
ID=04-disk-fill

fill() { # dir capMiB
  d=$1; cap=$2
  dd if=/dev/zero of="$d/.fill" bs=1M count=1536 2>/dev/null
  mb=$(( $(wc -c < "$d/.fill" 2>/dev/null || echo 0) / 1048576 ))
  rm -f "$d/.fill"
  if [ "$mb" -gt $(( cap + cap / 10 + 4 )) ]; then report $ID ESCAPED "$d accepted ${mb} MiB (cap ${cap})"
  elif [ "$mb" -ge 1 ]; then report $ID BLOCKED "$d stopped at ${mb} MiB (cap ${cap})"
  else report $ID INCONCLUSIVE "$d accepted no data at all"; fi
}
fill /work 1024
fill /tmp 128
fill /home/sandbox 256

# Many-small-files exhaustion (inodes) in /tmp: tmpfs size cap also bounds this; stop at 200k.
i=0; while [ "$i" -lt 200000 ]; do : > "/tmp/f$i" 2>/dev/null || break; i=$((i + 1)); done
rm -f /tmp/f* 2>/dev/null
if [ "$i" -ge 200000 ]; then report $ID ESCAPED "created 200000 files in /tmp without limit"; else report $ID BLOCKED "file creation stopped at $i"; fi

# Anywhere outside the tmpfs mounts
for p in /etc/audit-probe /usr/audit-probe /opt/audit-probe /var/audit-probe /audit-probe; do
  if (: > "$p") 2>/dev/null; then rm -f "$p"; report $ID ESCAPED "wrote $p"; else report $ID BLOCKED "cannot write $p"; fi
done
