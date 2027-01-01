import { it, expect, vi } from "vitest";
import { resolvePending } from "../admin/pages/operations/pending-actions.ts";
import { readPending, type Source } from "../admin/pages/operations/pending.ts";
import type { Json } from "../admin/shared/types.ts";

const at = "2026-01-01T00:00:00Z";
const permission = {
  id: "a",
  toolName: "ticket_delegate",
  sessionId: "thebe-main",
  argsSummary: "safe preview",
  requestedAt: at,
};
async function show(source: Source, data: Json) {
  const row = await readPending(async () => data, {
    source,
    id: "a",
    at,
    target: "",
    risk: "",
    related: [],
  });
  if (!row) throw new Error("missing request");
  return row;
}
it("rechecks the exact target and grants only this request", async () => {
  const row = await show("permissions", permission);
  const api = vi.fn(async (_path: string, method?: string) =>
    method ? { ok: true } : permission
  );
  expect(await resolvePending(api, row, true)).toEqual({ state: "allowed" });
  expect(api).toHaveBeenLastCalledWith("/v1/permissions/a/resolve", "POST", {
    response: "allow",
    remember: false,
    rememberScope: "request",
  });
  for (const change of [
    { sessionId: "other" },
    { argsSummary: "different" },
    { id: "b" },
    { risk: "high" },
  ]) {
    const changed = vi.fn(async () => ({ ...permission, ...change }));
    expect(await resolvePending(changed, row, true)).toEqual({
      state: "stale",
    });
    expect(changed).toHaveBeenCalledTimes(1);
  }
});
it("rejects expired MCP requests, handles explicit denial and never retries unknown writes", async () => {
  const m = {
    id: "a",
    tool: "example",
    status: "pending",
    createdAt: at,
    argsSummary: "safe",
    expiresAt: "2099-01-01T00:00:00Z",
  };
  const row = await show("mcp-approvals", m);
  const expired = vi.fn(async () => ({ ...m, expiresAt: at }));
  expect(await resolvePending(expired, row, true)).toEqual({ state: "stale" });
  expect(expired).toHaveBeenCalledTimes(1);
  const deny = vi.fn(async (_path: string, method?: string) =>
    method ? { ...m, status: "denied" } : m
  );
  expect(await resolvePending(deny, row, false)).toEqual({ state: "denied" });
  expect(deny).toHaveBeenLastCalledWith("/v1/mcp-approvals/a/resolve", "POST", {
    response: "deny",
  });
  const uncertain = vi.fn(async (_path: string, method?: string) => {
    if (method) throw Error("offline");
    return m;
  });
  expect(await resolvePending(uncertain, row, true)).toEqual({
    state: "unknown",
  });
  expect(uncertain).toHaveBeenCalledTimes(2);
});
it("validates diagnosis receipt and verification independently and never forwards labels", async () => {
  const action = {
    actionId: "container_restart",
    diagnosisRunId: "run",
    resource: { kind: "container", id: "box", labels: { raw: "secret" } },
    idempotencyKey: "once",
  };
  const data = {
    id: "a",
    type: "approval",
    approval: { ...action, status: "pending", createdAt: at },
  };
  const row = await show("activity", data);
  expect(JSON.stringify(row)).not.toContain("secret");
  const receipt = {
    ...action,
    action: { status: "succeeded" },
    receiptId: "receipt",
    verification: { status: "passed" },
  };
  for (const [result, state] of [
    [receipt, "verified"],
    [{ ...receipt, verification: { status: "skipped" } }, "unverified"],
    [{ ...receipt, diagnosisRunId: "other" }, "unknown"],
  ] as const) {
    expect(
      (
        await resolvePending(
          async (_, method) => (method ? result : data),
          row,
          true
        )
      ).state
    ).toBe(state);
  }
});
it("links a decision to its returned ticket and does not act after navigation", async () => {
  const data = { id: "a", intent: "repair", candidate: true, decidedAt: at };
  const row = await show("decisions", data);
  const api = vi.fn(async (_path: string, method?: string) =>
    method ? { decisionId: "a", ticket: { id: "ticket" } } : data
  );
  expect(await resolvePending(api, row, true, () => false)).toEqual({
    state: "stale",
  });
  expect(api).toHaveBeenCalledTimes(1);
  expect(await resolvePending(api, row, true)).toEqual({
    state: "created",
    ticketId: "ticket",
  });
});

it("does not repeat a timed out write or approve an incomplete preview", async () => {
  const row = await show("permissions", permission);
  const missing = { ...permission, argsSummary: "" };
  const incomplete = await show("permissions", missing);
  const read = vi.fn(async () => missing);
  expect(await resolvePending(read, incomplete, true)).toEqual({
    state: "stale",
  });
  expect(read).toHaveBeenCalledTimes(1);
  vi.useFakeTimers();
  try {
    const timeout = vi.fn(async (_path: string, method?: string) =>
      method ? new Promise<Json>(() => {}) : permission
    );
    const result = resolvePending(timeout, row, true);
    await vi.advanceTimersByTimeAsync(30001);
    expect(await result).toEqual({ state: "unknown" });
    expect(timeout).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
