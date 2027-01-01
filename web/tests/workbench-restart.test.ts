import { expect, it, vi } from "vitest";
import { restartCore, checkRestart } from "../admin/shared/restart.ts";
import { AdminApiError } from "../admin/shared/api.ts";
it("never replays an interrupted restart and requires a new healthy instance", async () => {
  let id = "old",
    ok = false;
  const api = vi.fn(async (path: string) => {
    if (path.endsWith("/restart")) throw TypeError("closed");
    if (path.endsWith("/maintenance"))
      return { instanceId: id, restartMode: "exit" };
    return { ok };
  });
  const { before } = await restartCore(api, () => true);
  expect(await checkRestart(api, before)).toBeUndefined();
  id = "new";
  expect(await checkRestart(api, before)).toBeUndefined();
  ok = true;
  expect(await checkRestart(api, before)).toHaveProperty("version.ok", true);
  expect(api.mock.calls.filter(([p]) => p.endsWith("/restart"))).toHaveLength(
    1
  );
});
it("does not issue restart after sign-out or on missing process identity", async () => {
  const api = vi.fn(async () => ({ instanceId: "old" }));
  await expect(restartCore(api, () => false)).rejects.toThrow();
  expect(api).toHaveBeenCalledOnce();
  await expect(
    restartCore(
      async () => ({}),
      () => true
    )
  ).rejects.toThrow();
  await expect(
    checkRestart(async () => {
      throw new AdminApiError(401, "expired");
    }, "before")
  ).rejects.toMatchObject({ status: 401 });
});
