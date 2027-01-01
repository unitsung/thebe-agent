import { expect, it, vi } from "vitest";
import { AdminApiError } from "../admin/shared/api.ts";
import {
  absolutePath,
  backupCommands,
  migrationCommands,
  receiptCommands,
} from "../admin/pages/maintenance/commands.ts";
import { preview, verify } from "../admin/pages/maintenance/migration.ts";
import {
  diagnose,
  operate,
  problem,
} from "../admin/pages/maintenance/status.ts";

it("keeps partial health evidence without copying host paths, private errors or credentials", async () => {
  const { report } = await diagnose(async (path) => {
    if (path === "/v1/health")
      return {
        ok: true,
        sources: [{ state: "failing", lastError: "private API key" }],
        push: { storage: { state: "write_error", unsavedChanges: 4 } },
      };
    if (path === "/v1/system/status") return { ok: true, quiesced: true };
    if (path === "/v1/system/isolation")
      return {
        workspace: { exists: true, path: "/private/files" },
        sandbox: { mode: "os", verified: true, enforced: false },
        warnings: ["private"],
      };
    throw new AdminApiError(403, "private denial");
  });
  expect(report).toMatchObject({
    online: true,
    paused: true,
    workspace: true,
    sandbox: "unverified",
    failingSources: 1,
    pushAtRisk: true,
    problems: [{ endpoint: "/v1/system/maintenance", reason: "permission" }],
  });
  expect(JSON.stringify(report)).not.toContain("private");
  expect(problem(new AdminApiError(501, ""))).toBe("unsupported");
});

it("requires fresh state and a verified transition, never retrying an uncertain restart", async () => {
  let paused = false;
  const api = vi.fn(async (path: string, method?: string) => {
    if (method === "POST") {
      if (path.endsWith("restart")) throw new Error("offline");
      if (path.endsWith("reap")) return { ok: true, reaped: 3 };
      if (path.endsWith("/quiesce")) paused = true;
      return { ok: true };
    }
    return { ok: true, quiesced: paused };
  });
  await expect(operate(api, "unquiesce", true)).rejects.toMatchObject({
    status: 409,
  });
  expect(api).toHaveBeenCalledTimes(1);
  await operate(api, "quiesce", false);
  expect(api).toHaveBeenLastCalledWith("/v1/system/status");
  await expect(operate(api, "unquiesce", true)).rejects.toThrow("unconfirmed");
  expect(await operate(api, "reap", true)).toBe(3);
  await expect(operate(api, "restart", true)).rejects.toThrow("offline");
  expect(
    api.mock.calls.filter(([path]) => path.endsWith("restart"))
  ).toHaveLength(1);
});

it("quotes host paths as literal arguments, keeps the workspace opt-in and separates restore from verification", () => {
  const plain = backupCommands("/srv/thebe backup");
  expect(plain.create).toBe(
    "docker compose stop -t 15 && thebe backup create \"$PWD\" '/srv/thebe backup'"
  );
  expect(plain.verify).toBe("thebe backup verify \"$PWD\" '/srv/thebe backup'");
  expect(plain.restore).toBe(
    "docker compose stop -t 15 && thebe backup verify \"$PWD\" '/srv/thebe backup' && thebe backup restore \"$PWD\" '/srv/thebe backup' --confirm"
  );
  const choice = backupCommands(
    "/srv/thebe backup",
    "/mnt/Lee's $(name); archive"
  );
  expect(choice.create).toContain(
    " --workspace '/mnt/Lee'\\''s $(name); archive'"
  );
  expect(choice.restore).toContain(
    " --confirm --workspace '/mnt/Lee'\\''s $(name); archive'"
  );
  for (const target of [
    "relative",
    "/home/../x",
    "/",
    "//share",
    "/x\nrun",
    "/x\u202erun",
    "/API_TOKEN=sample",
  ]) {
    expect(absolutePath(target)).toBe(false);
    expect(() => backupCommands(target)).toThrow();
  }
});

it("accepts only a matching read-only preview and retains the reason a migration is blocked", async () => {
  const request = { root: "workspace", mode: "copy", target: "/new" } as const;
  const source = {
    path: "/work",
    readable: true,
    writable: true,
    exists: true,
    mount: "/",
    device: "1",
    files: 12,
    bytes: 10000,
    freeBytes: 0,
  };
  const result = {
    root: "workspace",
    mode: "copy",
    source,
    target: { ...source, path: "/new" },
    ready: false,
    issues: ["insufficient_space"],
    warnings: [],
    derivedOutput: false,
    skillReferences: 2,
  };
  const api = vi.fn(async () => result);
  expect(await preview(api, request, "/work")).toMatchObject({
    ready: false,
    issues: ["insufficient_space"],
  });
  expect(api).toHaveBeenCalledWith(
    "/v1/system/migration/preview",
    "POST",
    request
  );
  await expect(preview(api, request, "/changed")).rejects.toThrow();
  await expect(
    preview(api, { ...request, mode: "mount" }, "/work")
  ).rejects.toThrow();
  await expect(
    preview(async () => ({ ...result, ready: true }), request, "/work")
  ).rejects.toThrow();
  expect(migrationCommands(request, false).preview).toBe(
    "thebe migrate preview workspace '/new' --mode copy"
  );
  expect(migrationCommands(request, true).apply).toBe(
    "docker compose stop -t 15 && docker compose run --rm --no-deps thebe-core node /app/dist/cli.js migrate apply workspace '/new' --mode copy --confirm"
  );
});

it("keeps active-path verification separate from a disk-only result and rejects unrelated receipts", async () => {
  const id = "1".repeat(32);
  const data = {
    id,
    mode: "empty",
    root: "output",
    source: "/old",
    target: "/new",
    active: false,
    ok: true,
    issues: [],
    files: 0,
    bytes: 0,
  };
  const api = vi.fn(async () => data);
  await expect(verify(api, id + "/rollback")).rejects.toThrow();
  expect(api).not.toHaveBeenCalled();
  expect((await verify(api, id)).active).toBe(false);
  expect(api).toHaveBeenCalledWith("/v1/system/migration/" + id);
  await expect(verify(api, "2".repeat(32))).rejects.toThrow();
  expect(receiptCommands(id, false).rollback).toBe(
    "thebe migrate rollback " + id + " --confirm"
  );
  expect(() => receiptCommands(id + ";run", true)).toThrow();
});
