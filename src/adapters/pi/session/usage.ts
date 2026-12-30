import type {
  SessionEntry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { RuntimeUsageEntry } from "../../../agent/runtime/interface.ts";

function usageSource(entry: SessionEntry) {
  switch (entry.type) {
    case "usage":
      return entry;
    case "message":
      if (entry.message.role === "assistant") return entry.message;
      if (entry.message.role === "toolResult")
        return { usage: entry.message.usage };
      return;
    case "compaction":
    case "branch_summary":
      return { usage: entry.usage };
  }
}

export function sessionUsage(
  manager: Pick<SessionManager, "getEntries" | "getEntryCount">
) {
  const openedAt = manager.getEntryCount();
  return {
    cursor: () => manager.getEntryCount(),
    since(cursor = openedAt): RuntimeUsageEntry[] {
      const result: RuntimeUsageEntry[] = [];
      const entries = manager.getEntries();
      for (let i = cursor; i < entries.length; i++) {
        const entry = entries[i]!;
        const source = usageSource(entry);
        if (!source?.usage) continue;
        const { input, output, cacheRead, cacheWrite, cost } = source.usage;
        if (!(input + output + cacheRead + cacheWrite || cost.total > 0))
          continue;
        result.push({
          entryId: entry.id,
          providerId: "provider" in source ? source.provider : "unknown",
          modelId: "model" in source ? source.model : "unknown",
          tokens: { input, output, cacheRead, cacheWrite },
          cost: cost.total,
        });
      }
      return result;
    },
  };
}
