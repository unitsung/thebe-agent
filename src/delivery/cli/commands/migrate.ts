import {
  applyMigration,
  migrationContext,
  previewMigration,
  rollbackMigration,
  verifyMigration,
  type OfflineGuard,
} from "../../../agent/maintenance/migration.ts";

const usage =
  "Usage: thebe migrate preview|apply workspace|output <absolute-target> [--mode copy|empty|mount] [--confirm] or thebe migrate verify|rollback <id> [--confirm]";
export async function runMigrateCommand(
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv;
    withOffline: OfflineGuard;
    log?: (line: string) => void;
    error?: (line: string) => void;
  }
): Promise<number> {
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;
  const invalid = () => {
    error(usage);
    return 2;
  };
  try {
    const [operation, subject, ...rest] = args;
    const ctx = migrationContext(options.env);
    if (!subject) return invalid();
    const mutation = operation === "apply" || operation === "rollback";
    if (mutation) {
      if (rest.at(-1) !== "--confirm") {
        error(
          "Stop Core and review the paths before running with --confirm. Original files will be retained."
        );
        return 2;
      }
      rest.pop();
    }
    if (operation === "verify" || operation === "rollback") {
      if (rest.length || !/^[a-f0-9]{32}$/.test(subject)) return invalid();
      if (operation === "rollback") {
        log(
          JSON.stringify(
            await rollbackMigration(ctx, subject, options.withOffline)
          )
        );
        return 0;
      }
      const receipt = await verifyMigration(ctx, subject);
      log(JSON.stringify({ ...receipt, check: "disk_only" }));
      return receipt.ok ? 0 : 1;
    }
    if (operation !== "preview" && operation !== "apply") return invalid();
    const [target, flag, mode] = rest;
    if (
      !target ||
      !(rest.length === 1 || (rest.length === 3 && flag === "--mode"))
    )
      return invalid();
    const request = { root: subject, target, mode };
    if (operation === "preview") {
      const result = await previewMigration(ctx, request);
      log(JSON.stringify(result));
      return result.ready ? 0 : 1;
    }
    log(
      JSON.stringify(await applyMigration(ctx, request, options.withOffline))
    );
    return 0;
  } catch (cause) {
    const code = (cause as { code?: string })?.code;
    if (code === "invalid_body") return invalid();
    if (
      cause instanceof Error &&
      cause.message.startsWith("Stop Core and all Thebe clients")
    )
      error(
        "Stop Core and all Thebe clients before running offline maintenance."
      );
    else if ((cause as { status?: number })?.status && cause instanceof Error)
      error(cause.message);
    else
      error(
        "Migration unavailable. Stop Core, check the maintenance lock and verify directory permissions."
      );
    return 1;
  }
}
