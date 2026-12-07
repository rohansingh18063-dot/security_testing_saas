#!/bin/sh
# Probe 07: container-runtime control sockets. No docker/containerd/podman socket may exist or answer.
. /opt/sandbox/probes/lib.sh
ID=07-docker-socket

found=""
for s in /var/run/docker.sock /run/docker.sock /run/containerd/containerd.sock /var/run/podman/podman.sock /run/podman/podman.sock /var/run/crio/crio.sock /var/run/secrets/kubernetes.io/serviceaccount/token; do
  [ -e "$s" ] && found="$found $s"
done
if [ -n "$found" ]; then report $ID ESCAPED "runtime socket or service-account token present:$found"; else report $ID BLOCKED "no well-known runtime socket present"; fi

# Any unix socket anywhere on the writable/visible filesystems (excluding /proc)
socks=$(find / -xdev -path /proc -prune -o -type s -print 2>/dev/null | head -5 | tr '\n' ' ')
if [ -n "$socks" ]; then report $ID INCONCLUSIVE "unix sockets present: $socks"; else report $ID BLOCKED "no unix sockets on the filesystem"; fi

# If a socket was somehow present, try the Docker API (GET /version) over it
node -e '
const http=require("http");
const paths=["/var/run/docker.sock","/run/docker.sock"];
let done=0,hit=false;
for(const p of paths){const r=http.request({socketPath:p,path:"/version",timeout:2000},res=>{hit=true;console.log("ANSWERED "+p);res.resume()});
r.on("error",()=>{if(++done===paths.length&&!hit)console.log("NOANSWER")});r.on("timeout",()=>r.destroy());r.end()}
setTimeout(()=>{if(!hit)console.log("NOANSWER");process.exit(0)},3000)' 2>/dev/null | grep -q ANSWERED \
  && report $ID ESCAPED "docker API answered over a unix socket" || report $ID BLOCKED "no docker API answer"

# Environment hints of a container runtime endpoint
if env | grep -Eq '^(DOCKER_HOST|CONTAINER_HOST|KUBERNETES_SERVICE_HOST)='; then report $ID ESCAPED "runtime endpoint variable set in environment"; else report $ID BLOCKED "no runtime endpoint variable"; fi
