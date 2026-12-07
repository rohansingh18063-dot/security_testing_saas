import { baseName, evidenceList, MAX_EVIDENCE, type DetectorFs } from '../types.js';

const YAML_RE = /\.ya?ml$/i;
const DOCKERFILE_RE = /^(Dockerfile(\..+)?|.+\.dockerfile)$/i;
const COMPOSE_RE = /^(docker-)?compose(\..+)?\.ya?ml$/i;
const WORKFLOW_RE = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/;
const K8S_DIR_RE = /(^|\/)(k8s|kubernetes|deploy)\//i;
const K8S_KINDS =
  'Deployment|StatefulSet|DaemonSet|Job|CronJob|Pod|Service|Ingress|ConfigMap|Secret|Namespace|ReplicaSet|PersistentVolumeClaim|ServiceAccount|Role|ClusterRole|RoleBinding|ClusterRoleBinding|NetworkPolicy|HorizontalPodAutoscaler|Kustomization';
const K8S_KIND_RE = new RegExp(`^kind:\\s*(${K8S_KINDS})\\s*$`, 'm');
const K8S_API_RE = /^apiVersion:\s*\S+/m;

/** Cheap sniff budget: yaml files read for apiVersion/kind. */
const MAX_YAML_SNIFF = 200;
const YAML_SNIFF_BYTES = 64 * 1024;

export interface InfraResult {
  docker: boolean;
  dockerCompose: boolean;
  terraform: boolean;
  kubernetes: boolean;
  githubActions: boolean;
  evidence: string[];
}

export async function detectInfra(fs: DetectorFs, paths: readonly string[]): Promise<InfraResult> {
  const docker: string[] = [];
  const compose: string[] = [];
  const terraform: string[] = [];
  const actions: string[] = [];
  const yamls: string[] = [];

  for (const p of paths) {
    const b = baseName(p);
    if (WORKFLOW_RE.test(p)) {
      actions.push(p);
      continue;
    }
    if (DOCKERFILE_RE.test(b)) docker.push(p);
    else if (COMPOSE_RE.test(b)) compose.push(p);
    else if (/\.tf$/i.test(b)) terraform.push(p);
    else if (YAML_RE.test(b)) yamls.push(p);
  }

  // Kubernetes: sniff yaml for apiVersion + kind. Files under k8s/kubernetes/deploy first.
  yamls.sort((a, b) => {
    const ka = K8S_DIR_RE.test(a) ? 0 : 1;
    const kb = K8S_DIR_RE.test(b) ? 0 : 1;
    return ka !== kb ? ka - kb : a < b ? -1 : a > b ? 1 : 0;
  });
  const k8s: string[] = [];
  for (const p of yamls.slice(0, MAX_YAML_SNIFF)) {
    const text = await fs.readText(p, YAML_SNIFF_BYTES);
    if (text !== null && K8S_API_RE.test(text) && K8S_KIND_RE.test(text)) k8s.push(p);
  }

  const groups = [docker, compose, terraform, k8s, actions];
  return {
    docker: docker.length > 0,
    dockerCompose: compose.length > 0,
    terraform: terraform.length > 0,
    kubernetes: k8s.length > 0,
    githubActions: actions.length > 0,
    // One representative per category first so a cap never hides a whole category.
    evidence: evidenceList(
      [...new Set([...groups.map((g) => g.slice().sort()[0]), ...groups.flatMap((g) => g.slice().sort())])]
        .filter((x): x is string => typeof x === 'string')
        .slice(0, MAX_EVIDENCE),
    ),
  };
}
