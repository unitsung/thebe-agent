import { expect, it, vi } from "vitest";
import { loadAdminStatus } from "../admin/shared/status.ts";
import type { Json } from "../admin/shared/types.ts";

function mockApi(responses: Record<string, Json | Error> = {}) {
  return vi.fn(async (path: string) => {
    const result = responses[path] ?? {};
    if (result instanceof Error) throw result;
    return result;
  });
}

it("loads available sections and preserves failed reads instead of reporting empty lists", async () => {
  const api = mockApi({
    "/v1/health": { version: "test", capabilities: ["mcp-oauth"] },
    "/v1/system/status": { quiesced: false },
    "/v1/skills": new Error("Skill registry unavailable"),
    "/v1/schedules": { schedules: [] },
    "/v1/push/identity": { available: true, invitationsAvailable: true },
    "/v1/oauth/connections": { connections: [{ id: "connector" }] },
  });
  await expect(loadAdminStatus(api)).resolves.toMatchObject({
    version: { version: "test", quiesced: false },
    skills: null,
    schedules: [],
    invitationsAvailable: true,
    oauthEnabled: true,
    connections: [{ id: "connector" }],
    errors: ["/v1/skills · Skill registry unavailable"],
  });
});

it("skips disabled OAuth and leaves pairing unavailable without invitation support", async () => {
  const api = mockApi({
    "/v1/push/identity": { available: true },
  });
  await expect(loadAdminStatus(api)).resolves.toMatchObject({
    invitationsAvailable: false,
    oauthEnabled: false,
    connections: null,
    errors: [],
  });
  expect(api).not.toHaveBeenCalledWith("/v1/oauth/connections");
});

it("reports an unavailable Core as a failed refresh", async () => {
  const api = mockApi({
    "/v1/system/status": new Error("Core unavailable"),
  });
  await expect(loadAdminStatus(api)).rejects.toThrow("Core unavailable");
});
