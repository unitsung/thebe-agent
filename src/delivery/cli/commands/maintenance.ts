import { lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { withOffline } from "../../../agent/maintenance/guard.ts";
import { thebeUserConfigPath } from "../../../agent/settings/user-config.ts";

export function parseBackup(argv: string[]) {
  const [action, deployDir, backupDir, ...args] = argv;
  if (
    (action !== "create" && action !== "restore" && action !== "verify") ||
    !deployDir ||
    !backupDir ||
    deployDir.startsWith("-") ||
    backupDir.startsWith("-")
  )
    return;
  let workspace: string | undefined;
  let confirm = false;
  while (args.length) {
    const flag = args.shift();
    if (flag === "--confirm" && action === "restore" && !confirm)
      confirm = true;
    else if (flag === "--workspace" && action !== "verify" && !workspace) {
      workspace = args.shift();
      if (!workspace || workspace.startsWith("-")) return;
    } else return;
  }
  if (action === "restore" && !confirm) return;
  return {
    action: action as "create" | "verify" | "restore",
    deployDir: resolve(deployDir),
    backupDir: resolve(backupDir),
    workspace: workspace && resolve(workspace),
    confirm,
  };
}

export async function runMaintenance(
  kind: "migrate" | "backup",
  argv: string[]
) {
  try {
    if (kind === "migrate") {
      const { runMigrateCommand } = await import("./migrate.ts");
      return await runMigrateCommand(argv, {
        env: process.env,
        withOffline: (operation) =>
          withOffline(dirname(thebeUserConfigPath()), operation),
      });
    }
    const command = parseBackup(argv);
    if (!command) {
      console.error(
        "Invalid backup command. Use thebe --help. Restore requires --confirm."
      );
      return 2;
    }
    const { runBackupCommand } = await import("./backup.ts");
    if (command.action === "verify") return await runBackupCommand(command);
    if (!lstatSync(command.deployDir).isDirectory()) throw new Error();
    return await withOffline(join(command.deployDir, "data", "config"), () =>
      runBackupCommand(command)
    );
  } catch {
    console.error(
      "Cannot enter offline maintenance. Check the deployment paths and permissions, then stop Core and all clients."
    );
    return 1;
  }
}
