import type { AdminApi } from "../shared/types.ts";
import { readPage } from "../pages/tasks/catalog.ts";

export type SearchRow = { id: string; title: string };
export async function ticketIndex(
  api: AdminApi,
  signal: AbortSignal
): Promise<SearchRow[]> {
  signal.throwIfAborted();
  const { tickets } = await readPage(api, "/v1/tickets?view=execution");
  signal.throwIfAborted();
  if (!Array.isArray(tickets)) throw new Error("Incompatible response");
  const rows = new Map<string, SearchRow>();
  for (const value of tickets) {
    const ticket = value?.ticket;
    if (
      typeof ticket?.id !== "string" ||
      !/^[a-f0-9]{32}$/.test(ticket.id) ||
      typeof ticket.title !== "string"
    )
      continue;
    rows.set(ticket.id, {
      id: ticket.id,
      title: ticket.title.trim() || ticket.id,
    });
  }
  return [...rows.values()];
}
export function matchingTickets(rows: SearchRow[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return [];
  return rows.filter((row) => {
    const index =
      row.title.toLowerCase() + " " + row.id + " ticket task 工单 任务";
    return terms.every((term) => index.includes(term));
  });
}

// Results arrive independently. Keyboard focus follows the item, not the row number.
export function searchIndex(
  rows: { id: string }[],
  selectedId: string | undefined,
  delta = 0
) {
  if (!rows.length) return -1;
  const current = Math.max(
    0,
    rows.findIndex((row) => row.id === selectedId)
  );
  return (current + delta + rows.length) % rows.length;
}
