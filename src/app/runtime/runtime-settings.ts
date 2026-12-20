import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readPiSdkVersion } from "../../adapters/pi/packages.ts";
import { loadRuntimePreferences } from "../../agent/settings/user-config.ts";
import { DEFAULT_RUNTIME } from "./runtime-registry.ts";

export type RuntimeSettings = ReturnType<typeof createRuntimeSettings>;

export function createRuntimeSettings(input: {
  configPath: string;
  env: NodeJS.ProcessEnv;
  configured?: unknown;
}) {
  const configured =
    typeof input.configured === "string" &&
    input.configured.trim().toLowerCase() === DEFAULT_RUNTIME
      ? DEFAULT_RUNTIME
      : null;
  const source = input.env.THEBE_RUNTIME?.trim()
    ? "env"
    : configured
      ? "config"
      : "default";
  return {
    get() {
      const { plugins } = loadRuntimePreferences(input.configPath);
      return {
        active: DEFAULT_RUNTIME,
        configured,
        source,
        features: {
          codemode: plugins?.builtin?.["nas-codemode"] !== false,
          fork: true,
          revert: true,
          packages: true,
          multiProvider: true,
        },
        versions: readSdkVersions(),
      };
    },
  };
}

let cachedSdkVersions: { pi?: string } | undefined;

function readSdkVersions(): { pi?: string } {
  if (cachedSdkVersions) return cachedSdkVersions;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    try {
      const pkg = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8")
      ) as {
        name?: string;
        dependencies?: Record<string, string>;
      };
      if (pkg.name === "thebe-core" && pkg.dependencies) {
        const piVersion = readPiSdkVersion(pkg.dependencies);
        cachedSdkVersions = piVersion ? { pi: piVersion } : {};
        return cachedSdkVersions;
      }
    } catch {
      // walk up
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  cachedSdkVersions = {};
  return cachedSdkVersions;
}
