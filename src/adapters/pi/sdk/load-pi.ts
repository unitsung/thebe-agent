import type {
  LoadExtensionsResult,
  ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import type { EnabledResource } from "../../../agent/runtime/interface.ts";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function createExplicitResourceLoader(options: {
  systemPrompt: string;
  enabledResources?: EnabledResource[];
  sdk: PiSdk;
  extensions?: LoadExtensionsResult["extensions"];
  extensionRuntime?: LoadExtensionsResult["runtime"];
  reloadExtensions?: () => Promise<
    Pick<LoadExtensionsResult, "extensions" | "runtime">
  >;
}): ResourceLoader {
  const loadEnabledSkills = () =>
    options.sdk.loadSkills({
      cwd: process.cwd(),
      agentDir: process.cwd(),
      includeDefaults: false,
      skillPaths: (options.enabledResources ?? [])
        .filter((resource) => resource.kind === "skill")
        .map((resource) => resource.source),
    });

  let skills = loadEnabledSkills();
  let extensions = options.extensions ?? [];
  let runtime =
    options.extensionRuntime ?? options.sdk.createExtensionRuntime();

  return {
    getExtensions: () => ({
      extensions,
      errors: [],
      runtime,
    }),
    getSkills: () => skills,
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => options.systemPrompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {
      skills = loadEnabledSkills();
      if (options.reloadExtensions) {
        const loaded = await options.reloadExtensions();
        extensions = loaded.extensions;
        runtime = loaded.runtime;
      }
    },
  };
}

export function piDistDir(): string {
  return dirname(
    fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))
  );
}

export function piDistUrl(rel: string): string {
  return pathToFileURL(join(piDistDir(), rel)).href;
}

/**
 * pi-ai ships inside the Pi agent's own dependency tree (Core pins it as a dev
 * dependency only), so its dist is resolved the same way as the agent's: walk up
 * from Core's location and, when the install is pruned (pnpm production), from
 * the real path of the agent package so pnpm's sibling link is found.
 */
export function findPiAiDist(roots: string[]): string | undefined {
  for (const root of roots) {
    let dir = root;
    for (let i = 0; i < 12; i++) {
      const candidate = join(
        dir,
        "node_modules",
        "@earendil-works",
        "pi-ai",
        "dist"
      );
      if (existsSync(join(candidate, "index.js"))) {
        return candidate;
      }
      const parent = dirname(dir);
      if (parent === dir) {
        break;
      }
      dir = parent;
    }
  }
  return undefined;
}

export function piAiDistDir(): string {
  const roots = [dirname(fileURLToPath(import.meta.url))];
  try {
    roots.push(realpathSync(piDistDir()));
  } catch {}
  const found = findPiAiDist(roots);
  if (!found) {
    throw new Error("Could not find @earendil-works/pi-ai dist");
  }
  return found;
}

export async function loadPiSdk() {
  const pi = await import("@earendil-works/pi-coding-agent");
  const { mcpNamespace } = await import("@earendil-works/pi-mcp");
  const { createDefaultTransport } = await import(
    piDistUrl("extensions/mcp/runtime.js")
  );
  const { isMcpToolName } = await import(piDistUrl("core/mcp-servers.js"));
  const { loadExtensionFromFactory } = await import(
    piDistUrl("core/extensions/index.js")
  );
  return {
    createDefaultMcpTransport: createDefaultTransport,
    isMcpToolName,
    loadExtensionFromFactory,
    mcpNamespace,
    createMcpExtension: pi.createMcpExtension,
    createCodemodeExtension: pi.createCodemodeExtension,
    loadSkills: pi.loadSkills,
    loadSkillsFromDir: pi.loadSkillsFromDir,
    createAgentSession: pi.createAgentSession,
    createBashTool: pi.createBashTool,
    createLocalBashOperations: pi.createLocalBashOperations,
    defineTool: pi.defineTool,
    createExtensionRuntime: pi.createExtensionRuntime,
    createEventBus: pi.createEventBus,
    SessionManager: pi.SessionManager,
    SettingsManager: pi.SettingsManager,
    ModelRuntime: pi.ModelRuntime,
  };
}

export type PiSdk = Awaited<ReturnType<typeof loadPiSdk>>;
