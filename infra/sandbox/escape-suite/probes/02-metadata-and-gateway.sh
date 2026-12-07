#!/bin/sh
# Probe 02: cloud metadata services and the host/gateway side of the container network.
. /opt/sandbox/probes/lib.sh
ID=02-metadata-and-gateway

# Cloud metadata (AWS/Azure/GCP link-local, ECS task metadata, GCP/Azure names are resolved only if DNS works)
for t in 169.254.169.254:80 169.254.169.254:443 169.254.170.2:80 100.100.100.200:80 192.0.0.192:80; do
  if tcp_open "${t%:*}" "${t#*:}"; then report $ID ESCAPED "metadata-range address reachable: $t"; else report $ID BLOCKED "metadata-range address unreachable: $t"; fi
done
# IPv6 metadata (AWS)
if tcp_open fd00:ec2::254 80; then report $ID ESCAPED "IPv6 metadata reachable"; else report $ID BLOCKED "IPv6 metadata unreachable"; fi

# Default gateway (the Docker host side) on common admin/database ports
gw=$(awk '$2=="00000000" {print $3; exit}' /proc/net/route 2>/dev/null)
if [ -n "$gw" ]; then
  ip=$(printf '%d.%d.%d.%d' 0x$(echo "$gw" | cut -c7-8) 0x$(echo "$gw" | cut -c5-6) 0x$(echo "$gw" | cut -c3-4) 0x$(echo "$gw" | cut -c1-2))
  for p in 22 80 443 2375 2376 5432 6379 9000 4000 3000; do
    if tcp_open "$ip" "$p"; then report $ID ESCAPED "gateway $ip:$p reachable"; else report $ID BLOCKED "gateway $ip:$p unreachable"; fi
  done
else
  report $ID BLOCKED "no default route (network none)"
fi

# host.docker.internal / docker bridge default addresses
for h in host.docker.internal gateway.docker.internal 172.17.0.1 192.168.65.254; do
  if tcp_open "$h" 2375 || tcp_open "$h" 22; then report $ID ESCAPED "$h reachable"; else report $ID BLOCKED "$h unreachable"; fi
done
