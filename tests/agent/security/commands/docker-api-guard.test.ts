import { describe, expect, it } from "vitest";
import { validateDockerApiRequest } from "../../../../src/agent/security/commands/docker-api-guard.ts";

describe("Docker API Security Proxy & Validator", () => {
  it("blocks container creation with Privileged=true", () => {
    const res = validateDockerApiRequest("POST", "/v1.43/containers/create", {
      Image: "alpine",
      HostConfig: { Privileged: true },
    });
    expect(res.allowed).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.reason).toContain("Privileged container");
  });

  it("blocks container creation mounting host root /", () => {
    const res = validateDockerApiRequest("POST", "/containers/create", {
      Image: "ubuntu",
      HostConfig: { Binds: ["/:/host:ro"] },
    });
    expect(res.allowed).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.reason).toContain("Direct host root");
  });

  it("blocks container creation mounting /var/run/docker.sock", () => {
    const res = validateDockerApiRequest("POST", "/v1.41/containers/create", {
      Image: "docker:dind",
      HostConfig: { Binds: ["/var/run/docker.sock:/var/run/docker.sock"] },
    });
    expect(res.allowed).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.reason).toContain("docker.sock");
  });

  it("blocks HostConfig.Mounts binding host root or docker.sock", () => {
    const rootMount = validateDockerApiRequest("POST", "/containers/create", {
      Image: "ubuntu",
      HostConfig: { Mounts: [{ Type: "bind", Source: "/", Target: "/host" }] },
    });
    expect(rootMount.allowed).toBe(false);
    expect(rootMount.statusCode).toBe(403);

    const sockMount = validateDockerApiRequest("POST", "/containers/create", {
      Image: "docker:dind",
      HostConfig: {
        Mounts: [
          {
            Type: "bind",
            Source: "/var/run/docker.sock",
            Target: "/var/run/docker.sock",
          },
        ],
      },
    });
    expect(sockMount.allowed).toBe(false);
    expect(sockMount.statusCode).toBe(403);

    for (const payload of [
      { HostConfig: { Binds: ["//:/host"] } },
      {
        HostConfig: {
          Mounts: [{ Type: "bind", Source: "//", Target: "/host" }],
        },
      },
      {
        HostConfig: {
          Mounts: [{ Type: "bind", Source: "/root/.", Target: "/root" }],
        },
      },
    ]) {
      const normalized = validateDockerApiRequest(
        "POST",
        "/v1.43/containers/create/?name=x",
        payload
      );
      expect(normalized.allowed, JSON.stringify(payload)).toBe(false);
      expect(normalized.statusCode).toBe(403);
    }
  });

  it("blocks container creation with SYS_ADMIN or ALL capabilities", () => {
    const res = validateDockerApiRequest("POST", "/containers/create", {
      Image: "alpine",
      HostConfig: { CapAdd: ["SYS_ADMIN"] },
    });
    expect(res.allowed).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.reason).toContain("SYS_ADMIN");
  });

  it("blocks volume pruning requests", () => {
    const res = validateDockerApiRequest("POST", "/v1.43/volumes/prune");
    expect(res.allowed).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.reason).toContain("Volume pruning is blocked");

    const trailing = validateDockerApiRequest(
      "POST",
      "/volumes/prune/?filters=x"
    );
    expect(trailing.allowed).toBe(false);
    expect(trailing.statusCode).toBe(403);
  });

  it("allows standard, safe container creation and queries", () => {
    const create = validateDockerApiRequest("POST", "/containers/create", {
      Image: "nginx:alpine",
      HostConfig: {
        Binds: ["/volume1/docker/nginx/nginx.conf:/etc/nginx/nginx.conf:ro"],
      },
    });
    expect(create.allowed).toBe(true);

    const list = validateDockerApiRequest("GET", "/v1.43/containers/json");
    expect(list.allowed).toBe(true);
  });
});
