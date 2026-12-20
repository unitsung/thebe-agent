import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { syncAgentModelsFile } from "../../../../src/adapters/pi/config/provider-config.ts";

describe("syncAgentModelsFile", () => {
  it("leaves a models.json it cannot parse in place", () => {
    const dir = mkdtempSync(join(tmpdir(), "thebe-agent-dir-"));
    const modelsPath = join(dir, "models.json");
    writeFileSync(modelsPath, '{"providers":');

    expect(() => syncAgentModelsFile(dir)).toThrow(/Refusing to overwrite/);
    expect(readFileSync(modelsPath, "utf8")).toBe('{"providers":');
    rmSync(dir, { recursive: true, force: true });
  });

  it("merges configured provider endpoints without dropping existing models", () => {
    const dir = mkdtempSync(join(tmpdir(), "thebe-agent-dir-"));
    try {
      const path = join(dir, "models.json");
      const models = [{ id: "local" }];
      writeFileSync(
        path,
        JSON.stringify({ providers: { custom: { models } } })
      );
      syncAgentModelsFile(dir, {
        custom: { baseUrl: "https://provider.example" },
      });
      expect(JSON.parse(readFileSync(path, "utf8")).providers.custom).toEqual({
        models,
        baseUrl: "https://provider.example",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes models.json with private 0600 permissions", () => {
    const dir = mkdtempSync(join(tmpdir(), "thebe-agent-dir-"));
    try {
      syncAgentModelsFile(dir);
      if (process.platform !== "win32") {
        const info = statSync(join(dir, "models.json"));
        expect(info.mode & 0o077).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
