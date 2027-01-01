import { AdminApiError } from "./api.ts";
import type { AdminApi } from "./types.ts";
import { loadAdminStatus } from "./status.ts";

export async function restartCore(api: AdminApi, active: () => boolean) {
  const { instanceId: before, restartMode } = await api(
    "/v1/system/maintenance"
  );
  if (typeof before !== "string" || !before || !active())
    throw Error("Unable to verify the restart.");
  // An exiting process can close the connection before the acknowledgement arrives.
  // Only retry reads, even if the outcome is uncertain.
  const result = await api("/v1/system/restart", "POST", {}).catch((reason) => {
    if (reason instanceof AdminApiError) throw reason;
    return { mode: restartMode };
  });
  return { before, result, mode: result.mode === "exit" ? "exit" : "respawn" };
}

export async function checkRestart(api: AdminApi, before: string) {
  const { instanceId } = await api("/v1/system/maintenance");
  if (typeof instanceId !== "string" || !instanceId || instanceId === before)
    return;
  if ((await api("/v1/health")).ok !== true) return;
  return loadAdminStatus(api);
}
