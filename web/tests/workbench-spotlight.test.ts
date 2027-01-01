import { expect, it, vi } from "vitest";
import {
  ticketIndex,
  matchingTickets,
  searchIndex,
} from "../admin/shell/ticket-search.ts";

it("matches local terms against distinct tickets without admitting session ids, receipts or invalid paths", async () => {
  const id = "a".repeat(32);
  const ticket = { id, title: "检查 Backup", private: "credentials" };
  const api = vi
    .fn()
    .mockResolvedValue({
      tickets: [
        { ticket, receipt: { summary: "private" } },
        { ticket },
        { ticket: { id: "thebe-main", title: "Chat" } },
        { ticket: { id: "../other", title: "Bad" } },
        { ticket: { id: "b".repeat(32), title: "Run checks" } },
      ],
    });
  const rows = await ticketIndex(api, new AbortController().signal);
  expect(matchingTickets(rows, "   ")).toEqual([]);
  expect(matchingTickets(rows, "工单  backup")).toEqual([
    { id, title: "检查 Backup" },
  ]);
  expect(matchingTickets(rows, "AAAAA")).toHaveLength(1);
  expect(matchingTickets(rows, "task")).toHaveLength(2);
  expect(matchingTickets(rows, "private")).toHaveLength(0);
  expect(api.mock.calls).toEqual([["/v1/tickets?view=execution"]]);
});
it("drops a result from a closed search, even when the original read completes", async () => {
  const controller = new AbortController();
  const api = vi.fn(async () => ({ tickets: [] }));
  const pending = ticketIndex(api, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(ticketIndex(api, controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(api).toHaveBeenCalledTimes(1);
});
it("preserves the selected ticket when chats arrive and wraps both arrow keys", () => {
  const ticket = { id: "ticket:one" };
  const chat = { id: "chat:one" };
  expect(searchIndex([ticket], ticket.id)).toBe(0);
  expect(searchIndex([chat, ticket], ticket.id)).toBe(1);
  expect(searchIndex([chat, ticket], ticket.id, 1)).toBe(0);
  expect(searchIndex([chat, ticket], chat.id, -1)).toBe(1);
  expect(searchIndex([], ticket.id)).toBe(-1);
});
