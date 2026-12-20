import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import type { InstalledCommunityPlugin } from "../../../../../src/agent/extensions/plugins.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createPluginsService } from "../../../../../src/app/services/plugins-service.ts";
import type { RuntimeSettings } from "../../../../../src/app/runtime/runtime-settings.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

function stubContainerProvider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("unused");
    },
    getContainerLogs: async () => "",
    getStatusSummary: async () => ({
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 1,
    }),
  };
}

describe("Plugins HTTP & Recommended Skills", () => {
  it("lists runtime plugin switches, recommended skills, installs community packages, and enforces quiesced writes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-plugins-test-"));
    const configPath = join(dir, "config.json");
    const workspacePath = join(dir, "workspace");
    const agentDir = join(dir, "agent");
    const outputDirectory = join(dir, "outputs");
    let activeRuntime: "pi" | "dsh" = "pi";
    const installed: InstalledCommunityPlugin[] = [];

    const runtimeSettings: RuntimeSettings = {
      get: () => ({
        active: activeRuntime,
        configured: activeRuntime,
        source: "config",
      }),
      set: (value) => ({
        active: value ?? "dsh",
        configured: value,
        source: "config",
      }),
    };

    const plugins = createPluginsService({
      configPath,
      workspacePath,
      agentDir,
      outputDirectory,
      runtimeSettings: () => runtimeSettings,
      packages: {
        listConfiguredPackages: async () => [...installed],
        install: async (source, scope = "user") => {
          if (/[;\s]/.test(source)) {
            throw new Error("Package source contains disallowed characters");
          }
          installed.push({ source, scope });
        },
        remove: async (source, scope = "user") => {
          const idx = installed.findIndex(
            (p) => p.source === source && p.scope === scope
          );
          if (idx >= 0) installed.splice(idx, 1);
          return idx >= 0;
        },
        update: async () => {},
      },
      fetch: async (input) => {
        const url = String(input);
        const body = url.startsWith("https://api.github.com/repos/")
          ? { stargazers_count: 42 }
          : url.startsWith("https://registry.npmjs.org/") &&
              url.endsWith("/latest")
            ? { version: "1.2.3" }
            : {
                objects: [
                  {
                    package: {
                      name: "pi-web-access",
                      version: "0.48.0",
                      description: "Web tools for Pi",
                      links: {
                        npm: "https://www.npmjs.com/package/pi-web-access",
                      },
                    },
                  },
                ],
              };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
      workspacePath,
      outputDirectory,
      plugins,
      extraTools: () => plugins.activeTools(),
    });

    // 1. Overview lists real runtime plugins, recommended Office skills, and community support
    const res1 = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins")
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      ok: boolean;
      codemodeMode: string;
      builtin: Array<{ id: string; enabled: boolean }>;
      recommendedSkills: Array<{ id: string; source: string; name: string }>;
      community: { supported: boolean };
    };
    expect(body1.ok).toBe(true);
    expect(body1.community.supported).toBe(true);
    expect(body1.builtin.map((b) => b.id)).toEqual([
      "nas-codemode",
      "dsh-ptc",
      "dsh-office-kit",
    ]);
    expect(
      body1.recommendedSkills.some((s) => s.source === "TencentCloud/Octop")
    ).toBe(true);
    expect(
      body1.recommendedSkills.some(
        (s) => s.source === "anthropics/skills" && s.name === "pptx"
      )
    ).toBe(true);
    expect(body1.codemodeMode).toBe("on");

    // Toggle codemode mode to "only"
    const resMode = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins/codemode-mode", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "only" }),
      })
    );
    expect(resMode.status).toBe(200);
    expect(
      ((await resMode.json()) as { codemodeMode: string }).codemodeMode
    ).toBe("only");

    // Search npm registry endpoint
    const resSearch = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins/search?q=web")
    );
    expect(resSearch.status).toBe(200);
    const bodySearch = (await resSearch.json()) as {
      results: Array<{ source: string; version: string }>;
    };
    expect(bodySearch.results[0]?.source).toBe("npm:pi-web-access");

    // Badge figures come from Core so the page CSP never blocks them
    const resMeta = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/plugins/repo-meta?repo=acme/widgets"
      )
    );
    expect(resMeta.status).toBe(200);
    const bodyMeta = (await resMeta.json()) as {
      ok: boolean;
      stars?: number;
      repo?: string;
    };
    expect(bodyMeta.ok).toBe(true);
    expect(bodyMeta.repo).toBe("acme/widgets");
    expect(bodyMeta.stars).toBe(42);

    const resNpmMeta = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/plugins/repo-meta?npm=pi-web-access"
      )
    );
    expect(resNpmMeta.status).toBe(200);
    expect(((await resNpmMeta.json()) as { version?: string }).version).toBe(
      "1.2.3"
    );

    const resBadMeta = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/plugins/repo-meta?repo=not-a-slug%20with%20space"
      )
    );
    expect(resBadMeta.status).toBe(400);

    // 2. Toggle dsh-office-kit / nas-codemode persists to config.json
    const res2 = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins/builtin/nas-codemode", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      })
    );
    expect(res2.status).toBe(200);
    const saved = JSON.parse(await readFile(configPath, "utf8")) as {
      plugins?: { builtin?: Record<string, boolean> };
    };
    expect(saved.plugins?.builtin?.["nas-codemode"]).toBe(false);

    // 3. Install & remove community package on Pi
    const resInstall = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "npm:pi-web-access" }),
      })
    );
    expect(resInstall.status).toBe(200);
    const bodyInstall = (await resInstall.json()) as {
      community: { installed: InstalledCommunityPlugin[] };
    };
    expect(bodyInstall.community.installed).toHaveLength(1);

    // 4. Rejects unsafe package source
    const resUnsafe = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "npm:foo; rm -rf /" }),
      })
    );
    expect(resUnsafe.status).toBe(400);

    // 5. DSH runtime lists official bundles and toggles them cleanly
    activeRuntime = "dsh";
    const resDsh = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins")
    );
    expect(resDsh.status).toBe(200);
    const dshBody = (await resDsh.json()) as {
      community: {
        supported: boolean;
        engine: string;
        dshBundles?: Array<{ packageName: string }>;
      };
    };
    expect(dshBody.community.supported).toBe(true);
    expect(dshBody.community.engine).toBe("dsh");
    expect(
      dshBody.community.dshBundles?.some(
        (b) => b.packageName === "@deepseek-ai/dsh-timeline"
      )
    ).toBe(true);

    // 6. Quiesce blocks plugin mutations
    await app.agent.quiesce();
    const resQuiesced = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/plugins/builtin/dsh-office-kit", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      })
    );
    expect(resQuiesced.status).toBe(503);
    await app.agent.unquiesce();
    vi.restoreAllMocks();
  });
});
