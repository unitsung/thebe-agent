import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../../../../src/delivery/cli/commands/doctor.ts";

async function withTempWorkspaceAndConfig(
  config: Record<string, unknown>,
  run: (workspaceDir: string) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "thebe-doctor-"));
  const workspaceDir = join(dir, "workspace");
  await mkdir(workspaceDir, { recursive: true });
  await writeFile(
    join(dir, "config.json"),
    JSON.stringify({ workspacePath: workspaceDir, ...config }),
    "utf8"
  );
  const previousConfigDir = process.env.THEBE_CONFIG_DIR;
  process.env.THEBE_CONFIG_DIR = dir;
  try {
    await run(workspaceDir);
  } finally {
    if (previousConfigDir === undefined) delete process.env.THEBE_CONFIG_DIR;
    else process.env.THEBE_CONFIG_DIR = previousConfigDir;
    await rm(dir, { recursive: true, force: true });
  }
}

describe("runDoctor", () => {
  it("uses runtime from config.json when THEBE_RUNTIME is unset", async () => {
    await withTempWorkspaceAndConfig({ runtime: "pi" }, async () => {
      let output = "";
      const exitCode = await runDoctor({
        env: {},
        inContainer: false,
        dependencies: { errors: ["bwrap missing"], warnings: [] },
        write: (text) => {
          output += text;
        },
      });

      expect(exitCode).toBe(1);
      expect(output).toContain("sandbox mode:   os");
      expect(output).toContain("sandbox status: NOT ENFORCED");
      expect(output).toContain("bwrap missing");
    });
  });

  it("reports healthy OS sandbox when config.json sets runtime to pi and deps pass", async () => {
    await withTempWorkspaceAndConfig({ runtime: "pi" }, async () => {
      let output = "";
      const exitCode = await runDoctor({
        env: {},
        inContainer: false,
        dependencies: { errors: [], warnings: [] },
        write: (text) => {
          output += text;
        },
      });

      expect(exitCode).toBe(0);
      expect(output).toContain("sandbox mode:   os");
      expect(output).toContain("sandbox status: ACTIVE");
    });
  });
});
