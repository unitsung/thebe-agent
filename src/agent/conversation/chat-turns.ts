import { randomUUID } from "node:crypto";
import { httpError } from "../types.ts";

type Command = "steer" | "followUp" | "interrupt";
export type ChatTurnCommand = {
  turnId: string;
  requestId: string;
  command: Command;
  text?: string;
};
type Active = {
  turnId: string;
  requestId?: string;
  run: (command: Command, text: string) => Promise<void>;
  stopping: boolean;
};

export function createChatTurns() {
  const active = new Map<string, Active>();
  // Store IDs only. Old receipts are bounded and never authorize replay after a restart.
  const pending = new Set<string>();
  const recent = new Set<string>();
  async function once<T>(requestId: string, action: () => Promise<T>) {
    if (!/^[a-f0-9]{32}$/.test(requestId))
      throw httpError(400, "Invalid chat request ID");
    if (pending.has(requestId) || recent.has(requestId))
      throw httpError(409, "Duplicate chat request", "duplicate_request");
    pending.add(requestId);
    try {
      return await action();
    } finally {
      pending.delete(requestId);
      recent.add(requestId);
      if (recent.size > 4096) recent.delete(recent.values().next().value!);
    }
  }
  function begin(
    id: string,
    requestId: string | undefined,
    run: Active["run"]
  ) {
    const current = { turnId: randomUUID(), requestId, run, stopping: false };
    active.set(id, current);
    return () => {
      if (active.get(id) === current) active.delete(id);
    };
  }
  function status(id: string) {
    const current = active.get(id);
    return current
      ? {
          turnId: current.turnId,
          requestId: current.requestId,
          stopping: current.stopping,
        }
      : null;
  }
  async function control(id: string, action: ChatTurnCommand) {
    const { turnId, requestId, command, text } = action;
    const current = active.get(id);
    if (!current || current.turnId !== turnId || current.stopping)
      throw httpError(409, "Conversation turn changed", "turn_changed");
    if (
      command !== "interrupt" &&
      ((command !== "steer" && command !== "followUp") ||
        !text?.trim() ||
        text.length > 8192)
    )
      throw httpError(400, "Invalid chat command");
    await once(requestId, async () => {
      if (command === "interrupt") current.stopping = true;
      try {
        await current.run(command, text?.trim() ?? "");
      } catch (error) {
        if (command === "interrupt") current.stopping = false;
        throw error;
      }
    });
  }
  return { once, begin, status, control };
}
