import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { loadThebeUserConfig } from "../../../src/agent/settings/user-config.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function configFile(config: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "thebe-user-config-"));
  dirs.push(dir);
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify(config));
  return path;
}

it("keeps valid settings and provider overrides when unrelated fields have invalid types", () => {
  const path = configFile({
    autoCompact: "false",
    autoSummary: false,
    workspacePath: "/work",
    providers: {
      a: { baseUrl: 42 },
      b: { baseUrl: "https://provider.example" },
    },
    watchdog: { goalFirstMs: "bad", workerFirstMs: 5000 },
    plugins: {
      builtin: { "nas-codemode": false, other: "bad" },
      codemodeMode: "only",
    },
  });
  const config = loadThebeUserConfig(path);
  expect(config.autoCompact).toBeUndefined();
  expect(config.autoSummary).toBe(false);
  expect(config.workspacePath).toBe("/work");
  expect(config.providers?.a?.baseUrl).toBeUndefined();
  expect(config.providers?.b?.baseUrl).toBe("https://provider.example");
  expect(config.watchdog?.goalFirstMs).toBeUndefined();
  expect(config.watchdog?.workerFirstMs).toBe(5000);
  expect(config.plugins?.builtin?.["nas-codemode"]).toBe(false);
  expect(config.plugins?.builtin?.other).toBeUndefined();
  expect(config.plugins?.codemodeMode).toBe("only");
});

it("rejects an invalid workspace path before a fallback can select another workspace", () => {
  const path = configFile({ workspacePath: 42 });
  expect(() => loadThebeUserConfig(path)).toThrow(/workspacePath/);
});
