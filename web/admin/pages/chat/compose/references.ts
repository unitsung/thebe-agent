import type { AdminApi } from "../../../shared/types.ts";
import { ticketIndex } from "../../../shell/ticket-search.ts";

export const resources = ["ticket", "expert", "schedule"] as const;
export type Resource = (typeof resources)[number];

export async function references(
  api: AdminApi,
  kind: Resource,
  signal: AbortSignal
) {
  if (kind === "ticket") return ticketIndex(api, signal);
  const expert = kind === "expert";
  const data = await api(expert ? "/v1/subagents/profiles" : "/v1/schedules");
  signal.throwIfAborted();
  const rows = data[expert ? "profiles" : "schedules"];
  if (!Array.isArray(rows)) throw new Error("Resource list unavailable");
  const items = new Map<string, string>();
  for (const row of rows) {
    const id = expert ? row?.name : row?.id;
    if (
      typeof id !== "string" ||
      !/^[\w.-]{1,128}$/.test(id) ||
      id === "." ||
      id === ".."
    )
      continue;
    const title = expert ? row.description : row.title;
    items.set(id, typeof title === "string" ? title.slice(0, 100) : "");
  }
  return [...items].map(([id, title]) => ({ id, title }));
}

// Web Next serializes mentions into the editable message. Keep labels out of the prompt.
export function insertReference(
  text: string,
  offset: number,
  kind: Resource,
  id: string
) {
  const prefix = text.slice(0, offset);
  const before = prefix.replace(/(^|\s)@$/, "$1");
  const added =
    before +
    (before && !/\s$/.test(before) ? " " : "") +
    "@" +
    kind +
    ":" +
    id +
    " ";
  return { text: added + text.slice(offset), cursor: added.length };
}
