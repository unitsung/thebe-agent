import { afterEach, expect, it, vi } from "vitest";
import { request } from "../admin/shared/api.ts";
afterEach(() => vi.unstubAllGlobals());
it.each([
  [401, "unauthorized"],
  [409, "conflict"],
  [503, "quiesced"],
] as const)(
  "retains HTTP %i and the Core code without caching",
  async (status, code) => {
    const fetch = vi.fn(async () =>
      Response.json({ code, error: "Rejected" }, { status })
    );
    vi.stubGlobal("fetch", fetch);
    await expect(request("token", "/test")).rejects.toMatchObject({
      name: "AdminApiError",
      status,
      code,
      message: "Rejected",
    });
    expect(fetch).toHaveBeenCalledWith(
      "/test",
      expect.objectContaining({ cache: "no-store" })
    );
  }
);
