import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  loadPiPackageExtensions,
  resolveInstalledPackageResources,
  validatePackageSource,
} from "../../../src/adapters/pi/packages.ts";
import { loadPiSdk } from "../../../src/adapters/pi/sdk/load-pi.ts";

describe("validatePackageSource", () => {
  it("accepts safe npm, git, and GitHub package sources", () => {
    expect(validatePackageSource("npm:pi-web-access")).toBe(
      "npm:pi-web-access"
    );
    expect(validatePackageSource("@scope/pi-pkg@1.2.3")).toBe(
      "@scope/pi-pkg@1.2.3"
    );
    expect(validatePackageSource("git:owner/repo")).toBe("git:owner/repo");
    expect(validatePackageSource("https://github.com/owner/repo.git")).toBe(
      "https://github.com/owner/repo.git"
    );
  });

  it("rejects shell metacharacters and traversal", () => {
    expect(() => validatePackageSource("npm:foo; rm -rf /")).toThrow();
    expect(() => validatePackageSource("npm:foo$(id)")).toThrow();
    expect(() => validatePackageSource("../../../etc/passwd")).toThrow();
    expect(() => validatePackageSource("")).toThrow();
  });

  it("returns empty resources on clean workspace and loads real extension modules", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pi-pkg-ext-"));
    const resolved = await resolveInstalledPackageResources({
      cwd: dir,
      agentDir: join(dir, "agent"),
    });
    expect(resolved).toEqual({ extensionPaths: [], skillPaths: [] });

    const extPath = join(dir, "sample-ext.ts");
    await writeFile(
      extPath,
      `export default function (pi) {
        pi.registerTool({
          name: "sample_ext_ping",
          label: "Sample Ping",
          description: "Returns pong",
          parameters: { type: "object", properties: {} },
          async execute() { return { content: [{ type: "text", text: "pong" }] }; }
        });
      }`,
      "utf8"
    );
    const sdk = await loadPiSdk();
    const loaded = await loadPiPackageExtensions({
      paths: [extPath],
      cwd: dir,
      eventBus: sdk.createEventBus(),
      runtime: sdk.createExtensionRuntime(),
    });
    expect(loaded).toHaveLength(1);
  });
});
