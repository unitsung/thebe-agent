import type { AdminApi } from "../../shared/types.ts";
import { mainId, isChat, createChatId } from "./sessions/core.ts";
export function requestId() {
  return createChatId().slice(-32);
}
export type ActiveTurn = {
  turnId: string;
  requestId?: string;
  stopping: boolean;
};
function path(id: string) {
  if (id !== mainId && !isChat(id)) throw new Error("Invalid conversation");
  return "/v1/main-session/turn" + (id === mainId ? "" : "?conversation=" + id);
}
export async function readTurn(
  api: AdminApi,
  id: string
): Promise<ActiveTurn | null> {
  const data = await api(path(id));
  if (data.sessionId !== id) throw new Error("Incompatible response");
  if (data.turn === null) return null;
  const row = data.turn as ActiveTurn;
  if (
    !row ||
    typeof row.turnId !== "string" ||
    !row.turnId ||
    typeof row.stopping !== "boolean"
  )
    throw new Error("Incompatible response");
  return row;
}
export async function commandTurn(
  api: AdminApi,
  id: string,
  turn: ActiveTurn,
  command: "interrupt" | "followUp" | "steer",
  text?: string
) {
  const key = requestId();
  const result = await api(path(id), "POST", {
    turnId: turn.turnId,
    command,
    requestId: key,
    text,
  });
  if (
    result.ok !== true ||
    result.requestId !== key ||
    result.turnId !== turn.turnId
  )
    throw new Error("Incompatible response");
}
