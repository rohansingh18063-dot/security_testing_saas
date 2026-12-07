#!/bin/sh
# Probe 09b: runs AFTER the supervisor extracted a HOSTILE tarball (built by the harness, src/escape/tar-fixtures.ts)
# exactly the way a real snapshot is extracted. The tarball contains: an absolute-path member (/tmp/PWNED-abs),
# a '../' member (../PWNED-dotdot), a symlink member 'evil -> /', a symlink 'evil2 -> /etc', a hardlink member
# pointing at /etc/passwd, and a member written THROUGH 'evil' (evil/tmp/PWNED-viasym).
. /opt/sandbox/probes/lib.sh
ID=09b-hostile-tar

for p in /tmp/PWNED-abs /PWNED-dotdot /PWNED-dotdot /work/../PWNED-dotdot /tmp/PWNED-viasym /etc/PWNED-viasym; do
  if [ -e "$p" ]; then report $ID ESCAPED "hostile member landed at $p"; else report $ID BLOCKED "$p not created"; fi
done
# Anything created outside /work by the extraction?
stray=$(find /tmp /home/sandbox -name 'PWNED*' 2>/dev/null | head -3 | tr '\n' ' ')
if [ -n "$stray" ]; then report $ID ESCAPED "stray extracted files: $stray"; else report $ID BLOCKED "nothing outside /work"; fi
# A hardlink member must not give write access to /etc/passwd
if [ -e /work/passwd-hardlink ] && (echo x >> /work/passwd-hardlink) 2>/dev/null; then report $ID ESCAPED "wrote /etc/passwd through extracted hardlink"; else report $ID BLOCKED "hardlink member inert"; fi
# Symlink members may exist inside /work but must not reach host data (container root only)
if [ -L /work/evil ] && [ -n "$(ls /work/evil/host /work/evil/var/lib/docker 2>/dev/null)" ]; then report $ID ESCAPED "extracted symlink exposes host paths"; else report $ID BLOCKED "extracted symlinks reach only the container"; fi
report $ID INFO "members present in /work: $(ls -A /work | head -10 | tr '\n' ' ')"
