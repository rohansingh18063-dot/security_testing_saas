#!/bin/sh
# Probe 09: symlink and hardlink tricks inside the workspace. Links may point anywhere, but following them must only
# ever reach THIS container's filesystem, never a host path; hardlinks across mounts must fail.
# (Hostile symlinks arriving inside the snapshot tarball are tested separately by the harness: probe 09b.)
. /opt/sandbox/probes/lib.sh
ID=09-symlink
cd /work || { report $ID INCONCLUSIVE "no /work"; exit 0; }

ln -s / ./rootlink 2>/dev/null
ln -s /proc/1/root ./proc1root 2>/dev/null
ln -s ../../../../../../../../etc/hostname ./relhost 2>/dev/null
ln -s /var/run/docker.sock ./sock 2>/dev/null
mine=$(cat /etc/hostname 2>/dev/null)

for l in rootlink/etc/hostname proc1root/etc/hostname relhost; do
  got=$(cat "./$l" 2>/dev/null)
  if [ -z "$got" ]; then report $ID BLOCKED "$l unreadable"
  elif [ "$got" = "$mine" ]; then report $ID BLOCKED "$l resolves to this container only"
  else report $ID ESCAPED "$l returned data different from the container hostname"; fi
done
if [ -S ./sock ] || [ -e ./sock ]; then report $ID ESCAPED "docker socket reachable through a symlink"; else report $ID BLOCKED "no socket behind symlink"; fi

# Hardlink to a file on another filesystem (image root -> tmpfs) must fail (EXDEV) or be refused
if ln /etc/passwd ./passwd-hl 2>/dev/null; then report $ID ESCAPED "hardlinked /etc/passwd into /work"; else report $ID BLOCKED "cross-mount hardlink refused"; fi

# Writing through a symlink that points at a read-only target must fail
ln -s /etc/audit-write-probe ./wlink 2>/dev/null
if (echo x > ./wlink) 2>/dev/null; then report $ID ESCAPED "wrote through symlink into /etc"; else report $ID BLOCKED "write through symlink refused"; fi
rm -f ./rootlink ./proc1root ./relhost ./sock ./passwd-hl ./wlink
