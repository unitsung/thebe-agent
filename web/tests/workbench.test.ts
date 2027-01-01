import { expect, it, vi } from "vitest";
import {
  fromHash,
  toHash,
  pages,
  validPages,
  searchPages,
} from "../admin/shell/routes.ts";
import { loadCoreStatus, loadAdminStatus } from "../admin/shared/status.ts";

it("round trips every page through a unique route and leaves unrelated fragments alone", () => {
  for (const [page] of pages) expect(fromHash(toHash(page))).toBe(page);
  for (const hash of ["#proof=secret", "#/chat?token=abc", "#/missing", ""])
    expect(fromHash(hash)).toBeUndefined();
});

it("keeps only distinct valid favorites and combines localized terms with aliases", () => {
  const priority = validPages(["Usage", "Chat", "Usage", null, {}, "fake"]);
  expect(priority).toEqual(["Usage", "Chat"]);
  const t = (key: string) => (key === "Usage" ? "用量统计" : key);
  expect(
    searchPages("", t, priority)
      .slice(0, 2)
      .map(([key]) => key)
  ).toEqual(priority);
  expect(searchPages("  用量   unknown ", t, priority)).toHaveLength(0);
  expect(
    searchPages("  用量   PRICING ", t, priority).map(([key]) => key)
  ).toEqual(["Usage"]);
  expect(searchPages("微信", t, [])[0]?.[0]).toBe("Notifications");
});

it("verifies Core and maintenance before loading optional inventories without repeating the handshake", async () => {
  const api = vi.fn(async (path: string) => {
    if (path === "/v1/health") return { capabilities: ["mcp-oauth"] };
    if (path === "/v1/system/status") return { quiesced: true };
    throw new Error("offline");
  });
  const core = await loadCoreStatus(api);
  expect(core.version.quiesced).toBe(true);
  expect(api).toHaveBeenCalledTimes(2);
  const details = await loadAdminStatus(api, core);
  expect(details.skills).toBeNull();
  expect(details.errors).toContain("/v1/oauth/connections · offline");
  expect(api.mock.calls.filter(([path]) => path === "/v1/health")).toHaveLength(
    1
  );
});
