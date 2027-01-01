import { containsCredential } from "../../../../src/agent/security/redaction.ts";
import type { MigrationRequest } from "../../../../src/agent/maintenance/migration.ts";

export function absolutePath(input: string) {
  return (
    input.length > 1 &&
    input.length <= 4096 &&
    input.startsWith("/") &&
    input.trim() === input &&
    input
      .split("/")
      .slice(1)
      .every((part) => part && part !== "." && part !== "..") &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(input) &&
    !containsCredential(input)
  );
}

function pathArgument(path: string) {
  if (!absolutePath(path)) throw new Error("Invalid absolute path");
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

export function backupCommands(backup: string, workspace?: string) {
  const destination = '"$PWD" ' + pathArgument(backup);
  const extra =
    workspace === undefined ? "" : " --workspace " + pathArgument(workspace);
  return {
    create:
      "docker compose stop -t 15 && thebe backup create " + destination + extra,
    verify: "thebe backup verify " + destination,
    restore:
      "docker compose stop -t 15 && thebe backup verify " +
      destination +
      " && thebe backup restore " +
      destination +
      " --confirm" +
      extra,
  };
}

export const receiptId = (id: string) => /^[0-9a-f]{32}$/.test(id);
function migrate(container: boolean) {
  return (
    (container
      ? "docker compose run --rm --no-deps thebe-core node /app/dist/cli.js"
      : "thebe") + " migrate "
  );
}
function offline(container: boolean) {
  return container ? "docker compose stop -t 15 && " : "";
}
export function migrationCommands(input: MigrationRequest, container: boolean) {
  const { root, mode, target } = input;
  if (
    !["workspace", "output"].includes(root) ||
    !["copy", "empty", "mount"].includes(mode)
  )
    throw new Error("Invalid migration");
  const args = root + " " + pathArgument(target) + " --mode " + mode;
  return {
    preview: migrate(container) + "preview " + args,
    apply:
      offline(container) + migrate(container) + "apply " + args + " --confirm",
  };
}
export function receiptCommands(id: string, container: boolean) {
  if (!receiptId(id)) throw new Error("Invalid receipt ID");
  return {
    verify: migrate(container) + "verify " + id,
    rollback:
      offline(container) + migrate(container) + "rollback " + id + " --confirm",
  };
}
