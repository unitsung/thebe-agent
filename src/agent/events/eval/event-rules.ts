import type { Trigger } from "../sources/types.ts";

export const eventKinds = [
  "container.went_down",
  "container.unhealthy",
  "container.recovered",
  "container.removed",
  "container.appeared",
  "download.completed",
] as const;
export type EventKind = (typeof eventKinds)[number];
export type EventRule = {
  kind: EventKind;
  target: string;
  instruction: string;
};
export const eventSource = (kind: EventKind) =>
  kind === "download.completed" ? "download-completed" : "container-health";

// Keep the condition inside the existing text field so clients that round-trip
// plain rules preserve it. Reserve the prefix and fail closed on malformed input.
export function parseEventRule(text: string): EventRule | undefined {
  const match =
    /^\[event ([a-z._]+)(?: ([a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}))?\] ([\s\S]+)$/.exec(
      text
    );
  const kind = eventKinds.find((k) => k === match?.[1]);
  if (!kind || !match?.[3]?.trim()) return;
  return { kind, target: match[2] ?? "", instruction: match[3].trim() };
}

export function eventRuleText(rule: EventRule) {
  const target = rule.target.trim();
  const text =
    "[event " +
    rule.kind +
    (target ? " " + target : "") +
    "] " +
    rule.instruction.trim();
  const parsed = parseEventRule(text);
  if (
    parsed?.kind !== rule.kind ||
    parsed.target !== target ||
    parsed.instruction !== rule.instruction.trim()
  )
    return;
  return text;
}

export function matchesEvent(
  text: string,
  event: Pick<Trigger, "kind" | "source" | "resource">
) {
  if (!text.startsWith("[event ")) return true;
  const rule = parseEventRule(text);
  if (
    !rule ||
    rule.kind !== event.kind ||
    event.source !== eventSource(rule.kind)
  )
    return false;
  const download = rule.kind === "download.completed";
  if (event.resource?.kind !== (download ? "download" : "container"))
    return false;
  return (
    !rule.target ||
    rule.target ===
      (download ? event.resource.id.split(":")[0] : event.resource.id)
  );
}
