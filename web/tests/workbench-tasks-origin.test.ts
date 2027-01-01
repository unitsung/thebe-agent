import { expect, it } from "vitest";
import { linkedTicket, project } from "../admin/pages/tasks/catalog.ts";

const chat = "thebe-chat-" + "a".repeat(32);
function ticket(links: Record<string, unknown>) {
  return project("ticket", {
    ticket: {
      id: "ticket",
      title: "Backups",
      mandate: { requester: "chat" },
      links: { legacyGoalId: "executor", ...links },
    },
    stage: "running",
  });
}

it("separates the recorded app conversation from the execution session", () => {
  expect(
    ticket({ sourceSessionId: chat, sessionIds: ["executor", "thebe-main"] })
  ).toMatchObject({ session: chat, executor: "executor" });
  for (const sourceSessionId of [
    "thebe-im-" + "b".repeat(32),
    "thebe-main ",
    null,
    {},
  ])
    expect(
      ticket({ sourceSessionId, sessionIds: [chat] }).session
    ).toBeUndefined();
});

it("uses a unique legacy chat link and never assumes a chat requester was main", () => {
  expect(ticket({ sessionIds: ["executor", chat, chat] }).session).toBe(chat);
  for (const sessionIds of [["executor"], [chat, "thebe-main"], []])
    expect(ticket({ sessionIds }).session).toBeUndefined();
});

it("omits worker prompts and links by a unique executor even when a source chat exists", () => {
  const worker = project("worker", {
    runId: "a123456789",
    profileName: "goal-observer",
    parentSessionId: "executor",
    task: "# Durable coding goal\nInternal prompt",
    status: "running",
  });
  expect(worker.title).toBe("goal-observer · a1234567");
  expect(JSON.stringify(worker)).not.toContain("Internal prompt");
  const parent = ticket({ sourceSessionId: chat });
  expect(linkedTicket(worker, [parent])?.session).toBe(chat);
  expect(
    linkedTicket(worker, [parent, { ...parent, id: "second" }])
  ).toBeUndefined();
  expect(
    linkedTicket({ ...worker, session: "other" }, [parent])
  ).toBeUndefined();
});
