import { describe, expect, it } from "vitest";
import { notificationInbox } from "../web/lib/notification-inbox.js";

describe("notification inbox", () => {
  it("lists both approval types and a single actionable alert for each ticket after replay", () => {
    const at = "2026-12-04T12:00:00Z";
    const snapshot = {
      permissions: [
        {
          id: "duplicate",
          sessionId: "session-1",
          toolName: "write",
          requestedAt: at,
        },
      ],
      activity: [
        {
          id: "duplicate",
          updatedAt: at,
          approval: { summary: "Restart a container" },
        },
      ],
      tickets: [
        {
          ticket: { id: "ticket-1", title: "Restore service" },
          stage: "attention",
          execution: { updatedAt: "2026-12-03T12:00:00Z" },
        },
        {
          ticket: { id: "ticket-1", title: "Restore service" },
          stage: "failed",
          execution: { updatedAt: at },
        },
        {
          ticket: { id: "ticket-2", title: "Get status" },
          stage: "running",
          execution: { updatedAt: at },
        },
      ],
    };
    const rows = notificationInbox(snapshot);
    expect(
      rows.map(({ key, kind, linkId }) => ({ key, kind, linkId }))
    ).toEqual([
      { key: "activity:duplicate", kind: "activity", linkId: "duplicate" },
      { key: "runtime:duplicate", kind: "runtime", linkId: "session-1" },
      { key: "ticket:ticket-1", kind: "failed", linkId: "ticket-1" },
    ]);
    expect(
      notificationInbox({
        ...snapshot,
        tickets: [...snapshot.tickets].reverse(),
      })
    ).toEqual(rows);
  });
});
