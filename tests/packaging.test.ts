import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("Node packaging", () => {
  it("bundles with tsdown for Node ESM, keeping entries at the root", async () => {
    const config = await readFile(join(root, "tsdown.config.ts"), "utf8");
    expect(config).toContain("defineConfig");
    expect(config).toContain('format: ["esm"]');
    expect(config).toContain('platform: "node"');
    expect(config).toContain("fixedExtension: false");
    expect(config).toContain('entryFileNames: "[name].js"');
    expect(config).toContain('chunkFileNames: "chunks/[name]-[hash].js"');
    expect(config).toContain("sourcemap: false");
    expect(config).toContain("dts: false");
    expect(config).not.toContain("dts: true");
  });

  it("keeps all Pi packages on one release without shipping pi-ai directly", async () => {
    const pkg = JSON.parse(
      await readFile(join(root, "package.json"), "utf8")
    ) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const lock = JSON.parse(
      await readFile(join(root, "package-lock.json"), "utf8")
    ) as {
      packages: Record<string, { version?: string }>;
    };
    const version = "1.12.0";
    for (const name of ["pi-coding-agent", "pi-mcp", "pi-tui", "pi-ai"]) {
      const id = "@earendil-works/" + name;
      const deps = name === "pi-ai" ? pkg.devDependencies : pkg.dependencies;
      expect(deps[id], id).toBe("^" + version);
      expect(lock.packages["node_modules/" + id]?.version, id).toBe(version);
    }
    for (const name of ["pi-agent-core", "pi-codemode"]) {
      const id = "@earendil-works/" + name;
      expect(pkg.dependencies[id], id).toBeUndefined();
      expect(pkg.devDependencies[id], id).toBe(version);
      expect(lock.packages["node_modules/" + id]?.version, id).toBe(version);
    }
    expect(pkg.dependencies["@earendil-works/pi-ai"]).toBeUndefined();
  });

  it("keeps sandbox runtime on the patched Zod release", async () => {
    const pkg = JSON.parse(
      await readFile(join(root, "package.json"), "utf8")
    ) as {
      overrides?: Record<string, { zod?: string }>;
    };
    expect(pkg.overrides?.["@anthropic-ai/sandbox-runtime"]?.zod).toBe("4.6.7");
    const lock = JSON.parse(
      await readFile(join(root, "package-lock.json"), "utf8")
    ) as { packages?: Record<string, { version?: string }> };
    expect(lock.packages?.["node_modules/zod"]?.version).toBe("4.6.7");
  });

  it("dist keeps Node entries at the root and shared code in hashed chunks/", async () => {
    const names = await readdir(join(root, "dist"));
    expect(names).toEqual(
      expect.arrayContaining([
        "serve.js",
        "tui.js",
        "cli.js",
        "index.js",
        "chunks",
      ])
    );
    const chunks = await readdir(join(root, "dist", "chunks"));
    expect(chunks.some((name) => name.endsWith(".js"))).toBe(true);
    expect(chunks.some((name) => /-[a-z0-9]+\.js$/i.test(name))).toBe(true);
    const serve = await readFile(join(root, "dist/serve.js"), "utf8");
    expect(serve).toMatch(/["']\.\/chunks\//);
  });
});
