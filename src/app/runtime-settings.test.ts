import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRuntimeSettings } from "./runtime-settings.ts";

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
});
