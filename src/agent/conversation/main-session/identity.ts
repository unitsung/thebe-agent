export const MAIN_SESSION_ID = "thebe-main";

export function isIndependentChat(id: string): boolean {
  return /^thebe-chat-[a-f0-9]{32}$/.test(id);
}

export function isAssistantSession(id: string): boolean {
  return (
    id === MAIN_SESSION_ID ||
    isIndependentChat(id) ||
    /^thebe-im-[a-f0-9]{32}$/.test(id)
  );
}

/** A message channel has no transcript browser. App threads share only App history. */
export function canRecallSession(source: string, target: string): boolean {
  if (source === target) return true;
  if (source.startsWith("thebe-im-") || target.startsWith("thebe-im-"))
    return false;
  return source.startsWith("thebe-chat-") === target.startsWith("thebe-chat-");
}
