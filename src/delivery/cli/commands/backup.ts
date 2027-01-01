import {
  runBackup,
  type BackupCommand,
} from "../../../agent/maintenance/backup.ts";
import { BackupError } from "../../../agent/maintenance/backup-tree.ts";

export async function runBackupCommand(
  command: BackupCommand,
  options: { log?: (line: string) => void; error?: (line: string) => void } = {}
): Promise<number> {
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;
  try {
    const result = await runBackup(command);
    log(JSON.stringify(result));
    return 0;
  } catch (cause) {
    // Filesystem and JSON errors can contain credential values or private names.
    const code = (cause as NodeJS.ErrnoException)?.code;
    error(
      cause instanceof BackupError
        ? cause.message
        : code === "EEXIST"
          ? "Backup destination already exists. Choose a new directory."
          : code === "ENOSPC"
            ? "Insufficient space. Free space before retrying."
            : code === "EACCES" || code === "EPERM"
              ? "Permission denied. Check ownership and mount access."
              : "Backup operation failed. Keep Core stopped and verify paths, layout and permissions."
    );
    return 1;
  }
}
