import { describe, expect, it } from "vitest";
import { inspectDockerCommandSafety } from "../../../../src/agent/security/commands/docker-command-guard.ts";

describe("Docker Security Guard (Container Isolation Protection)", () => {
  it("strictly blocks privileged containers mounting host root", () => {
    const dangerous = [
      "docker run --privileged -v /:/host alpine",
      "podman run --privileged --volume /:/host ubuntu sh",
      "docker run -v /root:/root --privileged debian",
      "docker run --privileged -v /volume1:/volume1 alpine",
    ];

    for (const cmd of dangerous) {
      const res = inspectDockerCommandSafety(cmd);
      expect(res.allowed).toBe(false);
      expect(res.risk).toBe("critical");
      expect(res.requiresConfirmation).toBe(false); // strictly blocked
      expect(res.reason).toContain("Container breakout attempt");
    }
  });

  it("strictly blocks raw host root mount without privileged flag", () => {
    for (const cmd of [
      "docker run -v /:/host alpine",
      "docker run -v=/:/host alpine",
      "docker run --volume=/:/host alpine",
      "docker run --mount type=bind,source=/,target=/host alpine",
      "docker run --mount type=bind,src=/,dst=/host alpine",
      "docker run -v //:/host alpine",
      "docker run -v /.:/host alpine",
      "docker run --mount type=bind,src=/a/b/../..,dst=/host alpine",
    ]) {
      const res = inspectDockerCommandSafety(cmd);
      expect(res.allowed, cmd).toBe(false);
      expect(res.risk, cmd).toBe("critical");
      expect(res.reason, cmd).toContain("Direct host root (/) bind mount");
    }
  });

  it("downgrades privileged mode to human confirmation", () => {
    const res = inspectDockerCommandSafety("docker run --privileged nginx");
    expect(res.allowed).toBe(false);
    expect(res.risk).toBe("dangerous");
    expect(res.requiresConfirmation).toBe(true);
    expect(res.reason).toContain(
      "--privileged grants all Linux kernel capabilities"
    );
  });

  it("downgrades docker.sock mounting inside container to human confirmation", () => {
    for (const cmd of [
      "docker run -v /var/run/docker.sock:/var/run/docker.sock traefik",
      "docker run -v=/var/run/docker.sock:/var/run/docker.sock traefik",
      "docker run --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock traefik",
    ]) {
      const res = inspectDockerCommandSafety(cmd);
      expect(res.allowed, cmd).toBe(false);
      expect(res.risk, cmd).toBe("dangerous");
      expect(res.requiresConfirmation, cmd).toBe(true);
      expect(res.reason, cmd).toContain("docker.sock");
    }
  });

  it("downgrades volume prune to human confirmation", () => {
    for (const cmd of [
      "docker volume prune -f",
      "docker system prune -af --volumes",
      "docker --context prod volume prune -f",
      "docker -H unix:///var/run/docker.sock system prune --volumes",
    ]) {
      const res = inspectDockerCommandSafety(cmd);
      expect(res.allowed, cmd).toBe(false);
      expect(res.risk, cmd).toBe("dangerous");
      expect(res.requiresConfirmation, cmd).toBe(true);
      expect(res.reason, cmd).toContain("volume pruning");
    }
  });

  it("blocks unprivileged /root and /etc bind mounts for confirmation while keeping /volume1 safe", () => {
    for (const cmd of [
      "docker run -v /root:/root alpine",
      "docker run -v /root/.:/root alpine",
      "docker run -v /etc:/host_etc alpine",
      "docker run -v /etc/foo/..:/host_etc alpine",
    ]) {
      const res = inspectDockerCommandSafety(cmd);
      expect(res.allowed, cmd).toBe(false);
      expect(res.risk, cmd).toBe("dangerous");
      expect(res.requiresConfirmation, cmd).toBe(true);
    }

    const nas = inspectDockerCommandSafety(
      "docker run -v /volume1/app:/app nginx:alpine"
    );
    expect(nas.allowed).toBe(true);
    expect(nas.risk).toBe("safe");
  });

  it("allows safe inspection commands", () => {
    const safe = [
      "docker ps",
      "docker inspect web",
      "docker logs --tail 100 app",
      "docker images",
    ];

    for (const cmd of safe) {
      const res = inspectDockerCommandSafety(cmd);
      expect(res.allowed).toBe(true);
      expect(res.risk).toBe("safe");
      expect(res.requiresConfirmation).toBe(false);
    }
  });
});
