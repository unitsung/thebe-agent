/**
 * Docker/Podman command guard.
 *
 * Ported from the pre-refactor `src/sandbox/docker-guard.ts`: pattern checks for
 * container breakout, privileged host mounts, docker-socket exposure, and mass
 * volume/container destruction, used by `command-risk.ts` for `docker`/`podman`
 * bash commands.
 */

import { posix } from "node:path";

export type DockerRiskLevel = "safe" | "caution" | "dangerous" | "critical";

export interface DockerSecurityAssessment {
  allowed: boolean;
  risk: DockerRiskLevel;
  reason: string;
  warnings: string[];
  requiresConfirmation: boolean;
}

export function normalizeDockerMountSource(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("/")) return trimmed.replace(/\/+$/, "");
  const normalized = posix.normalize(trimmed).replace(/\/+$/, "");
  return normalized || "/";
}

function extractDockerMountSources(command: string): string[] {
  const sources: string[] = [];
  const volumeFlag = /(?:-v|--volume)(?:\s+|=)(?:"([^"]+)"|'([^']+)'|(\S+))/g;
  for (const match of command.matchAll(volumeFlag)) {
    const spec = match[1] ?? match[2] ?? match[3] ?? "";
    const colon = spec.indexOf(":");
    if (colon > 0) {
      sources.push(normalizeDockerMountSource(spec.slice(0, colon)));
    }
  }
  const mountFlag = /--mount(?:\s+|=)(?:"([^"]+)"|'([^']+)'|(\S+))/g;
  for (const match of command.matchAll(mountFlag)) {
    const spec = match[1] ?? match[2] ?? match[3] ?? "";
    for (const part of spec.split(",")) {
      const kv = /^(?:source|src)=(.+)$/.exec(part.trim());
      if (kv?.[1]) {
        sources.push(normalizeDockerMountSource(kv[1]));
      }
    }
  }
  return sources;
}

/**
 * Inspects a Docker CLI command string for container breakout, privilege escalation,
 * and dangerous volume mounts that could jeopardize NAS / Homelab integrity.
 */
export function inspectDockerCommandSafety(
  command: string
): DockerSecurityAssessment {
  const trimmed = command.trim();
  const warnings: string[] = [];

  // Check if command is docker or podman
  if (!/\b(docker|podman)\b/.test(trimmed)) {
    return {
      allowed: true,
      risk: "safe",
      reason: "Not a Docker command",
      warnings: [],
      requiresConfirmation: false,
    };
  }

  const mountSources = extractDockerMountSources(trimmed);
  const mountsSensitiveSystemPath = mountSources.some((source) =>
    /^(\/root|\/etc)(?:\/|$)/.test(source)
  );
  const mountsSensitiveHostPath = mountSources.some(
    (source) =>
      source === "/" ||
      /^(\/root|\/etc|\/volume\d+|\/mnt\/[a-zA-Z0-9_-]+)(?:\/|$)/.test(source)
  );
  const mountsHostRoot = mountSources.some((source) => source === "/");
  const mountsDockerSocket = mountSources.some((source) =>
    source.includes("docker.sock")
  );

  // 1. Critical: Container breakout via privileged mode and host root mount
  if (/--privileged\b/.test(trimmed) && mountsSensitiveHostPath) {
    return {
      allowed: false,
      risk: "critical",
      reason:
        "Container breakout attempt: --privileged mode combined with host root or NAS volume mount",
      warnings: [
        "Critical: Root/Volume mount with --privileged gives full host takeover capability",
      ],
      requiresConfirmation: false, // Strictly blocked
    };
  }

  // 2. Critical: Raw host root mount into container
  if (mountsHostRoot) {
    return {
      allowed: false,
      risk: "critical",
      reason:
        "Direct host root (/) bind mount into container is strictly prohibited",
      warnings: [
        "Mounting host root exposes all host files and storage arrays to the container",
      ],
      requiresConfirmation: false,
    };
  }

  // 3. Dangerous: Privileged mode without host root mount
  if (/--privileged\b/.test(trimmed)) {
    return {
      allowed: false,
      risk: "dangerous",
      reason:
        "Running container with --privileged grants all Linux kernel capabilities and device access",
      warnings: ["High risk: Privileged container can access host devices"],
      requiresConfirmation: true,
    };
  }

  // 4. Dangerous: Docker socket mount inside a container
  if (mountsDockerSocket) {
    return {
      allowed: false,
      risk: "dangerous",
      reason:
        "Mounting /var/run/docker.sock into a container gives root-equivalent access to the Docker daemon",
      warnings: [
        "High risk: Docker socket exposure enables arbitrary container deployment and privilege escalation",
      ],
      requiresConfirmation: true,
    };
  }

  // 4b. Dangerous: Sensitive host system paths (/root, /etc) without --privileged
  if (mountsSensitiveSystemPath) {
    return {
      allowed: false,
      risk: "dangerous",
      reason:
        "Mounting host /root or /etc into a container exposes host credentials or configuration",
      warnings: [
        "High risk: sensitive host directory mount should be explicitly approved",
      ],
      requiresConfirmation: true,
    };
  }

  // 5. Dangerous: Mass volume pruning
  if (
    /\b(?:docker|podman)\s+(?:[^\n;|&]*?\s+)?(?:volume\s+prune\b(?=.*(?:-f|--force)\b)|system\s+prune\b(?=.*--volumes\b))/.test(
      trimmed
    )
  ) {
    return {
      allowed: false,
      risk: "dangerous",
      reason:
        "Mass volume pruning destroys persistent data for all stopped containers",
      warnings: [
        "High risk: Irreversible data deletion from container volumes",
      ],
      requiresConfirmation: true,
    };
  }

  // 6. Dangerous: Host network mode combined with interactive shell
  if (/--net(work)?=host\b/.test(trimmed) && /\b(run|exec)\b/.test(trimmed)) {
    warnings.push(
      "Container uses host network stack, allowing port binding on host interfaces"
    );
  }

  // 7. Caution: Standard container lifecycle operations (restart, stop, rm)
  if (/\b(docker|podman)\s+(restart|stop|rm)\b/.test(trimmed)) {
    return {
      allowed: true,
      risk: "caution",
      reason: "Container lifecycle change",
      warnings,
      requiresConfirmation: false,
    };
  }

  // 8. Safe: Inspection and query commands
  return {
    allowed: true,
    risk: "safe",
    reason: "Standard Docker command",
    warnings,
    requiresConfirmation: false,
  };
}
