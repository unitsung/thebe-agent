import { afterEach, expect, it, vi } from "vitest";
import { request } from "../admin/shared/api.ts";
afterEach(() => vi.unstubAllGlobals());
it.each(["plain text", "[]", "null"])(
  "rejects malformed success data %s",
  async (raw) => {
    vi.stubGlobal("fetch", async () => new Response(raw));
    await expect(request("token", "/test")).rejects.toThrow("invalid response");
  }
);
it("preserves non-JSON failures and identifies maintenance without a code", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response("proxy error", { status: 503 }))
      .mockResolvedValueOnce(
        Response.json(
          { error: "System is quiesced for maintenance" },
          { status: 503 }
        )
      )
  );
  await expect(request("token", "/test")).rejects.toMatchObject({
    status: 503,
    maintenance: false,
    message: "Request failed (503)",
  });
  await expect(request("token", "/test")).rejects.toMatchObject({
    status: 503,
    maintenance: true,
  });
});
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
