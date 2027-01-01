import { expect, it, vi } from "vitest";
import {
  Changed,
  loadSupervisor,
  saveSetting,
  saveIdentity,
  validIdentity,
  validChange,
} from "../admin/pages/supervisor/agent-state.ts";
import { modelKey } from "../admin/pages/models/model-settings.ts";

const model = { providerId: "demo", modelId: "vision" };
const instructions = {
  instructions: "Use English",
  permissionMode: "manual",
  sandboxEnabled: true,
  mutable: ["instructions"],
  persistence: { enabled: true },
};
const policy = {
  revision: 2,
  acceptMode: "observe",
  modes: ["off", "observe", "auto"],
  rules: [{ text: "Watch disk space" }],
};
function budget(dailyTokens: number) {
  return {
    budget: {
      dailyTokens,
      remainingTokens: Math.max(0, dailyTokens - 2),
      paused: dailyTokens <= 2,
      resetsAt: "2027-02-03T00:00:00Z",
    },
    usage: { counted: 2 },
  };
}
async function setup(profile: Record<string, unknown> = instructions) {
  const data: Record<string, Record<string, unknown>> = {
    "/v1/settings/agent": profile,
    "/v1/main-session/model": { model: null },
    "/v1/main-session": { id: "thebe-main", initialized: false },
    "/v1/model": { models: [model] },
    "/v1/policy": policy,
    "/v1/usage/summary": budget(30),
    "/v1/tickets?view=execution": {
      tickets: [
        {
          ticket: { id: "ticket", title: "Inspect", createdAt: "2026-10-01" },
          stage: "running",
        },
        {
          ticket: { id: "other", title: "Review", createdAt: "2026-10-01" },
          stage: "attention",
        },
      ],
    },
    "/v1/schedules": {
      schedules: [
        { id: "late", title: "Second", enabled: true, nextRunAt: "2027-02-15" },
        { id: "early", title: "First", enabled: true, nextRunAt: "2027-02-01" },
        { id: "off", title: "Skip", enabled: false, nextRunAt: "2027-01-30" },
      ],
    },
    "/v1/schedules?kind=recipe": { schedules: [] },
    "/v1/subagents": { subagents: [] },
    "/v1/activity?source=background_task&limit=100": { items: [] },
  };
  const api = vi.fn(async (path: string, method?: string, body?: unknown) => {
    if (method === "PUT" && path === "/v1/usage/budget")
      return budget((body as { dailyTokens: number }).dailyTokens);
    if (method === "PUT" && path === "/v1/policy")
      return { ...policy, revision: 3, acceptMode: "auto" };
    if (method === "PUT" && path === "/v1/main-session/model") return { model };
    if (method === "PATCH") return { ...profile, ...(body as object) };
    return data[path] ?? {};
  });
  const state = await loadSupervisor(api);
  return { api, state, data, signal: new AbortController().signal };
}
it("updates only advertised profile fields, refusing stale edits and unsupported Core versions", async () => {
  const identity = {
    displayName: "Home",
    avatar: "star",
    responseLanguage: "auto",
  } as const;
  const current = {
    ...instructions,
    mutable: ["instructions", "identity"],
    identity,
  };
  const { api, state, data, signal } = await setup(current);
  expect(validIdentity(state, identity)).toBe(false);
  const next = { ...identity, displayName: "  Atlas  " };
  expect(validIdentity((await setup()).state, next)).toBe(false);
  expect(
    validIdentity(state, { ...identity, displayName: "\u202eunsafe" })
  ).toBe(false);
  const updated = await saveIdentity(api, state, next, signal);
  expect(updated.instructions?.identity?.displayName).toBe("Atlas");
  expect(api).toHaveBeenLastCalledWith("/v1/settings/agent", "PATCH", {
    identity: { ...identity, displayName: "Atlas" },
  });
  data["/v1/settings/agent"] = {
    ...current,
    identity: { ...identity, avatar: "sun" },
  };
  await expect(saveIdentity(api, state, next, signal)).rejects.toThrow(Changed);
  expect(api).toHaveBeenLastCalledWith("/v1/settings/agent");
});
it("groups active and upcoming work, flags missing inbox data and reuses the ticket response", async () => {
  const { api, state } = await setup();
  expect(state.active.map((task) => task.id)).toEqual(["ticket"]);
  expect(state.upcoming.map((task) => task.id)).toEqual(["early", "late"]);
  expect(state.pending.map((item) => item.id)).toEqual(["other"]);
  expect(state.partial).toBe(true);
  expect(
    api.mock.calls.filter(([path]) => path === "/v1/tickets?view=execution")
  ).toHaveLength(1);
});
it("only writes the chosen limit, preserves thresholds, and requires a fresh budget before a change", async () => {
  const { api, state, data, signal } = await setup();
  for (const input of ["", "-1", "1.2", "1e3", "9007199254740992"])
    expect(validChange(state, "budget", input)).toBe(false);
  const paused = await saveSetting(api, state, "budget", "0", signal);
  expect(paused.budget?.paused).toBe(true);
  expect(api).toHaveBeenLastCalledWith("/v1/usage/budget", "PUT", {
    dailyTokens: 0,
  });
  data["/v1/usage/summary"] = budget(12);
  await expect(
    saveSetting(api, paused, "budget", "40", signal)
  ).rejects.toThrow(Changed);
  expect(api).toHaveBeenLastCalledWith("/v1/usage/summary");
});
it("never enables unadvertised modes or accepts a different revision of the reviewed rules", async () => {
  const { api, state, data, signal } = await setup();
  expect(
    validChange(
      { ...state, policy: { ...state.policy!, modes: ["observe"] } },
      "policy",
      "auto"
    )
  ).toBe(false);
  data["/v1/policy"] = { ...policy, revision: 3 };
  await expect(
    saveSetting(api, state, "policy", "auto", signal)
  ).rejects.toThrow(Changed);
  data["/v1/policy"] = policy;
  const next = await saveSetting(api, state, "policy", "auto", signal);
  expect(next.policy?.acceptMode).toBe("auto");
  expect(api).toHaveBeenLastCalledWith("/v1/policy", "PUT", {
    acceptMode: "auto",
  });
});
it("normalizes instructions without sending credentials or oversized UTF-8 text", async () => {
  const { api, state, signal } = await setup();
  for (const content of ["API_TOKEN=sample", "文".repeat(1366), "Use English "])
    expect(validChange(state, "instructions", content)).toBe(false);
  const updated = await saveSetting(
    api,
    state,
    "instructions",
    " short\r\n answers ",
    signal
  );
  expect(updated.instructions?.instructions).toBe("short\n answers");
  expect(api).toHaveBeenLastCalledWith("/v1/settings/agent", "PATCH", {
    instructions: "short\n answers",
  });
});
it("rejects a running chat and selects only an available model without posting messages", async () => {
  const { api, state, data, signal } = await setup();
  expect(validChange(state, "model", "not listed")).toBe(false);
  await saveSetting(api, state, "model", modelKey(model), signal);
  expect(api).toHaveBeenLastCalledWith("/v1/main-session/model", "PUT", model);
  data["/v1/main-session"] = {
    id: "thebe-main",
    session: { thebeSessionId: "thebe-main", streaming: true },
  };
  await expect(
    saveSetting(api, state, "model", modelKey(model), signal)
  ).rejects.toThrow(Changed);
  expect(api.mock.calls.some(([, method]) => method === "POST")).toBe(false);
});
