import { expect, it, vi } from "vitest";
import { AdminApiError } from "../admin/shared/api.ts";
import { loadTasks, project, chatId } from "../admin/pages/tasks/catalog.ts";
import {
  createTicket,
  performAction,
  readLog,
  StaleTask,
  ticketRequest,
  UnconfirmedAction,
} from "../admin/pages/tasks/actions.ts";

const ticket = {
  ticket: {
    id: "one",
    title: "Check backups",
    links: { sessionIds: ["thebe-main"] },
    mandate: { requester: "owner" },
  },
  stage: "running",
  execution: {
    phase: "running",
    controls: { pause: true, stop: true },
    iteration: 1,
    maxIterations: 4,
  },
  assignment: { id: "attempt" },
  receipt: {},
  pendingPermissions: [],
};
const background = {
  type: "background_task",
  id: "provider-demo:one",
  task: {
    id: "one",
    sessionId: "provider-demo",
    status: "running",
    name: "Transfer",
  },
};

it("combines independent sources across activity pages and reports partial and inaccessible sources", async () => {
  const api = vi.fn(async (path: string) => {
    if (path.startsWith("/v1/tickets")) return { tickets: [ticket] };
    if (path === "/v1/subagents") throw new AdminApiError(403, "Forbidden");
    if (path.endsWith("kind=recipe")) throw new Error("offline");
    if (path === "/v1/schedules")
      return { schedules: [{ id: "one", title: "Weekly", enabled: false }] };
    return { items: [background], nextCursor: "next/page" };
  });
  const result = await loadTasks(api);
  expect(result.tasks.map((row) => row.kind).sort()).toEqual([
    "background",
    "schedule",
    "ticket",
  ]);
  expect(result.problems).toEqual(
    expect.arrayContaining([
      { kind: "inspection", reason: "unavailable" },
      { kind: "worker", reason: "denied" },
      { kind: "background", reason: "partial" },
    ])
  );
  expect(api).toHaveBeenCalledWith(
    "/v1/activity?source=background_task&limit=100&cursor=next%2Fpage"
  );
  expect(chatId(project("background", background).session)).toBeUndefined();
  expect(chatId(project("ticket", ticket).session)).toBe("thebe-main");
  expect(project("ticket", ticket).counts).toBe("1 / 4");
  expect(
    project("ticket", { ...ticket, execution: { iteration: 1 } }).counts
  ).toBeUndefined();
});
it("reuses the ticket creation request only for identical instructions after a lost response", async () => {
  const original = ticketRequest("Check backups");
  const api = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(ticket);
  await expect(createTicket(api, original)).rejects.toThrow("offline");
  expect(api).toHaveBeenCalledTimes(1);
  const retry = ticketRequest(" Check backups ", original);
  expect(await createTicket(api, retry)).toMatchObject({ id: "one" });
  expect(api.mock.calls[0]).toEqual(api.mock.calls[1]);
  expect(ticketRequest("Other", original).idempotencyKey).not.toBe(
    original.idempotencyKey
  );
});
it("honors Core controls and rejects stale assignments and mismatched receipts", async () => {
  const task = project("ticket", ticket);
  const api = vi
    .fn()
    .mockResolvedValueOnce({ ...ticket, assignment: { id: "another" } })
    .mockResolvedValueOnce(ticket)
    .mockResolvedValueOnce({ ...ticket, ticket: { id: "wrong" } });
  await expect(performAction(api, task, "resume")).rejects.toBeInstanceOf(
    StaleTask
  );
  expect(api).not.toHaveBeenCalled();
  await expect(performAction(api, task, "stop")).rejects.toBeInstanceOf(
    StaleTask
  );
  expect(api).toHaveBeenCalledTimes(1);
  await expect(performAction(api, task, "pause")).rejects.toBeInstanceOf(
    UnconfirmedAction
  );
  expect(api).toHaveBeenLastCalledWith("/v1/tickets/one/pause", "POST", {});
});
it("binds placement approval to the reviewed paths and submits only a matching denial", async () => {
  const pending = (destination: string) => ({
    ...ticket,
    execution: { controls: { reply: true } },
    receipt: {
      placementAttention: {
        id: "p1",
        source: "incoming",
        destination,
        state: "pending",
      },
    },
  });
  const shown = project("ticket", pending("storage"));
  const api = vi
    .fn()
    .mockResolvedValueOnce(pending("elsewhere"))
    .mockResolvedValueOnce(pending("storage"))
    .mockResolvedValueOnce({
      ...ticket,
      receipt: {
        placementReport: {
          id: "p1",
          source: "incoming",
          destination: "storage",
          state: "denied",
        },
      },
    });
  await expect(
    performAction(api, shown, "allowPlacement")
  ).rejects.toBeInstanceOf(StaleTask);
  expect(api).toHaveBeenCalledTimes(1);
  expect(
    (await performAction(api, shown, "denyPlacement")).placement?.state
  ).toBe("denied");
  expect(api).toHaveBeenLastCalledWith("/v1/tickets/one/reply", "POST", {
    placementId: "p1",
    placementDecision: "deny",
  });
});
it("keeps background stops session scoped and excludes tool payloads and thinking from worker logs", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(background)
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({
      ...background,
      task: { ...background.task, status: "stopped" },
    })
    .mockResolvedValueOnce({
      activity: [
        { kind: "thinking", title: "hidden" },
        { kind: "tool", title: "Inspect", input: "secret", output: "private" },
      ],
    });
  expect(
    (await performAction(api, project("background", background), "stop")).stage
  ).toBe("stopped");
  expect(api.mock.calls[1]).toEqual([
    "/v1/session/provider-demo/background-task/one/stop",
    "POST",
    {},
  ]);
  expect(await readLog(api, { kind: "worker", id: "run" })).toEqual([
    { at: "", type: "tool", detail: "Inspect" },
  ]);
});
