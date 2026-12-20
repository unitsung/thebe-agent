import { afterEach, expect, it, vi } from "vitest";
import { apiOrigin, request } from "../admin/shared/api.ts";
it("uses the API listener for browser requests and pairing URLs", async () => {
  vi.stubGlobal("document", { querySelector: () => ({ content: "8787" }) });
  vi.stubGlobal("location", { origin: "https://nas.local:8789" });
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  expect(apiOrigin()).toBe("https://nas.local:8787");
  await request("token", "/v1/access");
  expect(fetch.mock.calls[0]?.[0]).toBe("https://nas.local:8787/v1/access");
});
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
