import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, stat, statfs } from "node:fs/promises";
import { coreRunsInContainer } from "../../../../agent/security/isolation.ts";
import {
  migrationContext,
  previewMigration,
  verifyMigration,
} from "../../../../agent/maintenance/migration.ts";
import type { ThebeHttpContext } from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";

const instanceId = randomUUID();
const noStore = { "cache-control": "no-store" };
async function describe(path: string) {
  const allowed = async (mode: number) =>
    access(path, mode | constants.X_OK).then(
      () => true,
      () => false
    );
  const entry = await stat(path).catch(() => undefined);
  const dir = entry?.isDirectory() === true;
  const [readable, writable, space] = dir
    ? await Promise.all([
        allowed(constants.R_OK),
        allowed(constants.W_OK),
        statfs(path).catch(() => undefined),
      ])
    : ([false, false, undefined] as const);
  return {
    path,
    readable,
    writable,
    freeBytes: space ? space.bavail * space.bsize : null,
    device: dir ? String(entry.dev) : null,
  };
}

export async function handleMaintenance(context: ThebeHttpContext) {
  const { path, request } = context;
  const root = "/v1/system/migration/";
  if (path !== "/v1/system/maintenance" && !path.startsWith(root)) return;
  const owner = context.ownerDirectories?.(request);
  if (!owner) return json({ error: "Sign in as the owner" }, 403, noStore);
  const { configDir, workspacePath, outputDirectory } = owner;
  if (path === "/v1/system/maintenance" && request.method === "GET") {
    const [config, workspace, output] = await Promise.all(
      [configDir, workspacePath, outputDirectory].map(describe)
    );
    return json(
      {
        instanceId,
        container: coreRunsInContainer(),
        restartSupported: !!context.onRestart,
        restartMode: context.restartMode ?? "exit",
        paths: { config, workspace, output },
      },
      200,
      noStore
    );
  }
  if (!workspacePath || !outputDirectory)
    return json({ error: "Active directories unavailable" }, 503, noStore);
  if (path === root + "preview" && request.method === "POST") {
    const input = await readJson(request);
    return json(
      await previewMigration(migrationContext(process.env, owner), input),
      200,
      noStore
    );
  }
  const id = path.slice(root.length);
  if (/^[a-f0-9]{32}$/.test(id) && request.method === "GET")
    return json(
      await verifyMigration(migrationContext(process.env, owner), id),
      200,
      noStore
    );
  return json({ error: "Invalid maintenance request" }, 400, noStore);
}
