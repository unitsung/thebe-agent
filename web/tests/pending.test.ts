import { it, expect, vi } from "vitest";
import {
  loadPending,
  readPending,
  pendingKey,
} from "../admin/pages/operations/pending.ts";
import { AdminApiError } from "../admin/shared/api.ts";
import type { Json } from "../admin/shared/types.ts";
const at = "2026-12-29T00:00:00Z";
const permission = {
  id: "same",
  requestedAt: at,
  toolName: "restart",
  input: "private-value",
};
const issue = { id: "same", title: "restart", createdAt: at };
const data: Record<string, Json> = {
  activity: {
    items: [
      {
        id: "same",
        type: "approval",
        approval: {
          status: "pending",
          createdAt: at,
          resource: { name: "restart" },
        },
      },
    ],
  },
  permissions: { permissions: [permission, permission] },
  "mcp-approvals": {
    approvals: [
      { id: "old", status: "denied" },
      {
        id: "new",
        createdAt: at,
        expiresAt: "2099-01-01T00:00:00Z",
        tool: "restart",
        status: "pending",
      },
    ],
  },
  decisions: {
    decisions: [
      { id: "open", candidate: true, decidedAt: at },
      { id: "handled", candidate: true, dismissed: true },
    ],
  },
  tickets: {
    tickets: [
      { stage: "attention", ticket: issue, pendingPermissions: [permission] },
      { stage: "completed", ticket: { id: "closed" } },
    ],
  },
};
function source(path: string) {
  return path.split("?")[0]!.slice(4);
}
it("retains separate approvals, links the ticket and checks fresh state on open", async () => {
  const api = vi.fn(async (path: string) => data[source(path)]!);
  const view = await loadPending(api);
  expect(view.rows.map(pendingKey)).toEqual([
    "activity/same",
    "permissions/same",
    "mcp-approvals/new",
    "decisions/open",
    "tickets/same",
  ]);
  expect(view.rows[1]?.related).toEqual(["tickets/same"]);
  expect(view.rows[4]?.related).toEqual(["permissions/same"]);
  expect(JSON.stringify(view)).not.toContain("private-value");
  expect(
    await readPending(
      async () => ({ id: "new", status: "denied" }),
      view.rows[2]!
    )
  ).toBeUndefined();
  expect(api.mock.calls.every((args) => args.length === 1)).toBe(true);
});
it("keeps working sources and withholds inaccessible items and links", async () => {
  const view = await loadPending(async (path) => {
    if (source(path) === "permissions") throw new AdminApiError(403, "private");
    if (source(path) === "activity") throw new Error("offline");
    return data[source(path)]!;
  });
  expect(view.failed).toEqual(["activity"]);
  expect(JSON.stringify(view)).not.toContain("permissions");
  expect(view.rows).toHaveLength(3);
});
it("isolates a stalled source", async () => {
  vi.useFakeTimers();
  try {
    const pending = loadPending(async (path) =>
      source(path) === "tickets"
        ? new Promise<Json>(() => {})
        : data[source(path)]!
    );
    await vi.advanceTimersByTimeAsync(8001);
    expect((await pending).failed).toEqual(["tickets"]);
  } finally {
    vi.useRealTimers();
  }
});
