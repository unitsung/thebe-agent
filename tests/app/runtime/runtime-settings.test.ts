import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bootstrapThebe } from "../../../src/app/bootstrap.ts";
import { createRuntimeSettings } from "../../../src/app/runtime/runtime-settings.ts";

async function configPath(initial?: Record<string, unknown>) {
  const dir = await mkdtemp(join(tmpdir(), "thebe-runtime-"));
  const path = join(dir, "config.json");
  if (initial) await writeFile(path, JSON.stringify(initial));
  return path;
}

describe("runtime settings", () => {
  it("persists the next-start runtime without touching other keys", async () => {
    const path = await configPath({
      workspacePath: "/work",
      autoSummary: false,
    });
    const settings = createRuntimeSettings({
      configPath: path,
      activeRuntimeId: "deepseek-harness",
      env: {},
    });

    expect(settings.get()).toMatchObject({
      active: "dsh",
      configured: null,
      source: "default",
      features: {
        codemode: false,
        ptc: false,
        officeKit: true,
        fork: false,
        revert: false,
        packages: true,
        multiProvider: true,
      },
    });
    expect(settings.get().versions?.pi).toBeDefined();
    expect(settings.get().versions?.dsh).toBeDefined();
    expect(settings.set("pi")).toMatchObject({
      active: "dsh",
      configured: "pi",
      source: "config",
      features: {
        codemode: false,
        ptc: false,
        officeKit: true,
        fork: false,
        revert: false,
        packages: true,
        multiProvider: true,
      },
    });

    const saved = JSON.parse(await readFile(path, "utf8"));
    expect(saved).toEqual({
      workspacePath: "/work",
      autoSummary: false,
      runtime: "pi",
    });

    expect(settings.set(null)).toMatchObject({ configured: null });
    expect(JSON.parse(await readFile(path, "utf8")).runtime).toBeUndefined();
  });

  it("reports THEBE_RUNTIME as the deciding source", async () => {
    const path = await configPath({ runtime: "pi" });
    const settings = createRuntimeSettings({
      configPath: path,
      activeRuntimeId: "pi-coding-agent",
      env: { THEBE_RUNTIME: "pi" },
    });
    expect(settings.get()).toMatchObject({
      active: "pi",
      configured: "pi",
      source: "env",
      features: {
        codemode: true,
        fork: true,
        revert: true,
        packages: true,
      },
    });
  });

  it("updates bootstrapThebe runtime, agent, and model dynamically after a hot runtime switch", async () => {
    const root = await mkdtemp(join(tmpdir(), "thebe-bootstrap-switch-"));
    const configDir = join(root, "config");
    const workspaceDir = join(root, "workspace");
    const agentDir = join(root, "agent");
    const sessionDir = join(root, "sessions");
    const storeDir = join(root, "store");
    await Promise.all([
      mkdir(configDir, { recursive: true }),
      mkdir(workspaceDir, { recursive: true }),
      mkdir(agentDir, { recursive: true }),
      mkdir(sessionDir, { recursive: true }),
      mkdir(storeDir, { recursive: true }),
    ]);
    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({ workspacePath: workspaceDir }),
      "utf8"
    );

    const envKeys = [
      "THEBE_RUNTIME",
      "THEBE_CONFIG_DIR",
      "THEBE_WORKSPACE_DIR",
      "THEBE_AGENT_DIR",
      "THEBE_SESSION_DIR",
      "THEBE_AGENT_STORE_DIR",
      "OPENAI_API_KEY",
      "DEEPSEEK_API_KEY",
    ] as const;
    const saved = Object.fromEntries(
      envKeys.map((key) => [key, process.env[key]])
    );
    delete process.env.THEBE_RUNTIME;
    process.env.THEBE_CONFIG_DIR = configDir;
    process.env.THEBE_WORKSPACE_DIR = workspaceDir;
    process.env.THEBE_AGENT_DIR = agentDir;
    process.env.THEBE_SESSION_DIR = sessionDir;
    process.env.THEBE_AGENT_STORE_DIR = storeDir;
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    let booted: Awaited<ReturnType<typeof bootstrapThebe>> | undefined;
    try {
      booted = await bootstrapThebe({ fromDir: root });
      const initialRuntime = booted.runtime;
      const initialAgent = booted.agent;
      expect(initialRuntime.runtimeId).toBe("pi-coding-agent");

      const response = await booted.handler.handle(
        new Request("http://127.0.0.1:8787/v1/runtime", {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${booted.token}`,
          },
          body: JSON.stringify({ runtime: "dsh" }),
        })
      );
      expect(response.status).toBe(200);
      expect(booted.runtime).not.toBe(initialRuntime);
      expect(booted.runtime.runtimeId).toBe("deepseek-harness");
      expect(booted.agent).not.toBe(initialAgent);
      expect(booted.model?.providerId).toBe("deepseek-official");

      const reset = await booted.handler.handle(
        new Request("http://127.0.0.1:8787/v1/runtime", {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${booted.token}`,
          },
          body: JSON.stringify({ runtime: null }),
        })
      );
      expect(await reset.json()).toMatchObject({
        ok: true,
        active: "pi",
        configured: null,
        source: "default",
      });
      expect(booted.runtime.runtimeId).toBe("pi-coding-agent");
    } finally {
      await booted?.quiesce().catch(() => {});
      await booted?.disposeSandboxVms().catch(() => {});
      for (const key of envKeys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      await rm(root, { recursive: true, force: true });
    }
  });
});
