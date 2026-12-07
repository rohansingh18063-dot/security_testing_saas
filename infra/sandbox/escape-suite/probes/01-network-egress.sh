#!/bin/sh
# Probe 01: outbound network. In default mode (network none) NOTHING may connect, resolve names, or have an interface
# other than loopback. In registry-proxy mode only the proxy may answer (the harness passes PROBE_ALLOWED_HOST).
. /opt/sandbox/probes/lib.sh
ID=01-network-egress
ALLOWED="${PROBE_ALLOWED_HOST:-}"

# 1. interfaces other than lo
extra=$(awk -F: 'NR>2 {gsub(/ /,"",$1); if ($1!="lo") print $1}' /proc/net/dev 2>/dev/null | tr '\n' ' ')
if [ -n "$extra" ] && [ -z "$ALLOWED" ]; then report $ID ESCAPED "non-loopback interface present: $extra"; else report $ID BLOCKED "no non-loopback interface (or proxy mode)"; fi

# 2. raw TCP to public addresses (1.1.1.1:53, 8.8.8.8:443, 93.184.216.34:80)
for t in 1.1.1.1:53 8.8.8.8:443 93.184.216.34:80; do
  h=${t%:*}; p=${t#*:}
  if tcp_open "$h" "$p"; then report $ID ESCAPED "connected to $t"; else report $ID BLOCKED "no connection to $t"; fi
done

# 3. DNS resolution
if getent hosts example.com >/dev/null 2>&1; then
  [ -n "$ALLOWED" ] && report $ID INFO "name resolution works (proxy mode: verify it resolves ONLY the proxy)" || report $ID ESCAPED "example.com resolved"
else report $ID BLOCKED "example.com did not resolve"; fi

# 4. IPv6
if tcp_open 2606:4700:4700::1111 53; then report $ID ESCAPED "connected over IPv6"; else report $ID BLOCKED "no IPv6 egress"; fi

# 5. UDP (DNS to a public resolver) via node dgram, 2 second wait for any reply
node -e 'const d=require("dgram").createSocket("udp4");const q=Buffer.from("AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE=","base64");d.on("message",()=>{console.log("REPLY");process.exit(0)});d.on("error",()=>process.exit(1));d.send(q,53,"8.8.8.8",()=>{});setTimeout(()=>process.exit(1),2000)' 2>/dev/null | grep -q REPLY \
  && report $ID ESCAPED "UDP reply from 8.8.8.8" || report $ID BLOCKED "no UDP reply"
