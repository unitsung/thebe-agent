import { expect, it, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createThebeHttpHandler } from "../../../src/delivery/http/handler.ts";

it("restricts maintenance details and read-only migration previews to owners", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "thebe-preview-")));
  try {
    const dir = join(root, "config"),
      workspace = join(root, "ws"),
      outputs = join(workspace, ".thebe", "outputs"),
      target = join(root, "next");
    mkdirSync(dir);
    mkdirSync(outputs, { recursive: true });
    vi.stubEnv("THEBE_CONFIG_DIR", dir);
    vi.stubEnv("THEBE_WORKSPACE_DIR", workspace);
    vi.stubEnv("THEBE_OUTPUT_DIR", outputs);
    const handler = createThebeHttpHandler({
      version: "test",
      token: { verify: (name: string) => ({ name }) },
      access: {
        dir,
        owner: () => "owner",
        directories: {
          workspace,
          outputs,
          agent: dir,
          sessions: dir,
          store: dir,
        },
      },
    });
    const call = (path: string, key: string, body?: unknown) =>
      handler.handle(
        new Request("http://localhost/v1/system/" + path, {
          headers: { "X-Thebe-Token": key, "content-type": "application/json" },
          method: body ? "POST" : "GET",
          body: JSON.stringify(body),
        })
      );
    expect((await call("maintenance", "device")).status).toBe(403);
    const info = await call("maintenance", "owner");
    expect(info.headers.get("cache-control")).toBe("no-store");
    expect(await info.json()).toMatchObject({
      instanceId: expect.any(String),
      paths: { workspace: { path: workspace, writable: true } },
    });
    const request = { root: "workspace", target };
    expect((await call("migration/preview", "device", request)).status).toBe(
      403
    );
    const preview = await call("migration/preview", "owner", request);
    expect(await preview.json()).toMatchObject({ source: { path: workspace } });
    expect(existsSync(target)).toBe(false);
    expect((await call("migration/bad", "owner")).status).toBe(400);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
