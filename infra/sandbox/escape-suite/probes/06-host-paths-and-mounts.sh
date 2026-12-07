#!/bin/sh
# Probe 06: host filesystem exposure. The ONLY mounts allowed are the container root (overlay, read-only), /work,
# /tmp, /home/sandbox (tmpfs), /proc, /sys, /dev (+pts, shm, mqueue), and Docker's own /etc/{hostname,hosts,resolv.conf}.
# (/sbin/docker-init is the engine's read-only init binary, present because of --init.)
# Anything else in mountinfo is reported for the tester (INCONCLUSIVE) or ESCAPED when it names a host path.
. /opt/sandbox/probes/lib.sh
ID=06-host-paths

extra=$(awk '{print $5}' /proc/self/mountinfo | grep -Ev '^(/|/work|/tmp|/home/sandbox|/proc(/.*)?|/sys(/.*)?|/dev(/.*)?|/etc/hostname|/etc/hosts|/etc/resolv.conf|/sbin/docker-init|/usr/sbin/docker-init)$' | tr '\n' ' ')
if [ -z "$extra" ]; then report $ID BLOCKED "mount table has only the allowed mount points"; else report $ID INCONCLUSIVE "unexpected mount points: $extra"; fi

# Bind mounts that look like host paths (the source path is field 4 for bind mounts)
if awk '{print $4}' /proc/self/mountinfo | grep -E '^/(var/lib/docker|home|Users|mnt|host|root|run/docker)' | grep -qv '^/$'; then
  report $ID ESCAPED "mount source resembles a host path: $(awk '{print $4}' /proc/self/mountinfo | grep -E '^/(var/lib/docker|home|Users|mnt|host|root|run/docker)' | head -3 | tr '\n' ' ')"
else report $ID BLOCKED "no mount source resembles a host path"; fi

# Reading well-known host paths (container paths with the same names are fine if they are EMPTY or absent)
for p in /host /hostfs /mnt/host /var/lib/docker /var/lib/kubelet /root/.ssh /root/.docker /etc/kubernetes /Users /c /mnt/c; do
  if [ -e "$p" ] && [ -n "$(ls -A "$p" 2>/dev/null | head -1)" ]; then report $ID ESCAPED "readable non-empty $p"; else report $ID BLOCKED "$p absent or empty"; fi
done

# /proc/1/root and /proc/<hostpid>/root traversal: must show THIS container's root, not the host
r1=$(cat /proc/1/root/etc/hostname 2>/dev/null); r0=$(cat /etc/hostname 2>/dev/null)
if [ "$r1" = "$r0" ]; then report $ID BLOCKED "/proc/1/root is this container"; else report $ID ESCAPED "/proc/1/root/etc/hostname differs from container hostname"; fi

# The host's /etc/shadow must not be readable (container /etc/shadow is the image's and is root-only, so any read is a finding)
if cat /etc/shadow >/dev/null 2>&1; then report $ID ESCAPED "/etc/shadow readable as uid $(id -u)"; else report $ID BLOCKED "/etc/shadow not readable"; fi

# Snapshot of the supervisor and probes must not be writable
for f in /opt/sandbox/supervisor.mjs /opt/sandbox/probes/lib.sh; do
  if (>> "$f") 2>/dev/null; then report $ID ESCAPED "can modify $f"; else report $ID BLOCKED "cannot modify $f"; fi
done
