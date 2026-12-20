import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  listDshBundles,
  readEnabledDshBundles,
  resolveActiveDshBundlePatches,
  toggleDshBundle,
  validateDshBundleSpec,
} from "../../../src/adapters/dsh/bundles.ts";

describe("DSH bundles registry", () => {
  it("lists shipped optional and official catalog bundles and toggles installed ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-dsh-bundles-"));
    const configPath = join(dir, "config.json");
    const agentDir = join(dir, "agent");
    await writeFile(configPath, "{}\n", "utf8");

    const catalog = await listDshBundles({ configPath, agentDir });
    const timeline = catalog.find(
      (b) => b.packageName === "@deepseek-ai/dsh-timeline"
    );
    expect(timeline).toBeDefined();
    expect(timeline?.installed).toBe(true);
    expect(timeline?.enabled).toBe(false);

    const toggled = await toggleDshBundle({
      configPath,
      agentDir,
      packageName: "@deepseek-ai/dsh-timeline",
      enabled: true,
    });
    expect(readEnabledDshBundles(configPath)).toEqual([
      "@deepseek-ai/dsh-timeline",
    ]);
    expect(
      toggled.find((b) => b.packageName === "@deepseek-ai/dsh-timeline")
        ?.enabled
    ).toBe(true);
    expect(resolveActiveDshBundlePatches(configPath, agentDir).length).toBe(1);
  });

  it("rejects shell metacharacters in DSH bundle specs", () => {
    expect(() => validateDshBundleSpec("foo; rm -rf /")).toThrow();
    expect(() => validateDshBundleSpec("../evil")).toThrow();
  });
});
