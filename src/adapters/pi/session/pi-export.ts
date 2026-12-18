import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeExport } from "../../../agent/runtime/interface.ts";
import {
  redactStructured,
  redactToolOutput,
} from "../../../agent/security/redaction.ts";
import { mapPiMessages } from "./map-events.ts";
import { piDistUrl } from "../sdk/load-pi.ts";

type AgentSession = {
  sessionManager: unknown;
  state?: unknown;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fallbackExport(session: AgentSession): RuntimeExport {
  const raw = (session as { messages?: unknown }).messages;
  const messages = Array.isArray(raw)
    ? raw
    : typeof raw === "function"
      ? ((raw as () => unknown[])() ?? [])
      : [];
  const rows = mapPiMessages(messages);
  const jsonl = rows.map((row) => JSON.stringify(row)).join("\n");
  const htmlRows = rows
    .map(
      (row) =>
        `<li><strong>${escapeHtml(row.role)}</strong><pre>${escapeHtml(row.text)}</pre></li>`
    )
    .join("\n");
  return {
    jsonl,
    html: `<!DOCTYPE html><html><body><ol>${htmlRows}</ol></body></html>`,
  };
}

function safeEntry(line: string): string {
  if (!line.trim()) return line;
  const entry = JSON.parse(line);
  const message = entry.message;
  if (!message || message.role === "user") return line;
  const before = JSON.stringify(message);
  if (message.role === "assistant") {
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block?.type === "toolCall")
          block.arguments = redactStructured(block.arguments);
      }
    }
    if (typeof message.errorMessage === "string")
      message.errorMessage = redactToolOutput(message.errorMessage);
    if (message.stopReason === "error")
      message.content = redactStructured(message.content);
  } else if (["toolResult", "tool", "bashExecution"].includes(message.role)) {
    entry.message = redactStructured(message);
  }
  return before === JSON.stringify(entry.message)
    ? line
    : JSON.stringify(entry);
}

export async function exportPiSession(
  session: AgentSession
): Promise<RuntimeExport> {
  try {
    const jsonlMod = (await import(piDistUrl("core/session-export.js"))) as {
      exportSessionToJsonl: (
        manager: AgentSession["sessionManager"],
        outputPath?: string
      ) => string;
    };
    const htmlMod = (await import(piDistUrl("core/export-html/index.js"))) as {
      exportSessionToHtml: (
        manager: AgentSession["sessionManager"],
        state?: unknown,
        options?: string | { outputPath?: string }
      ) => Promise<string>;
    };
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-export-"));
    try {
      const jsonlPath = jsonlMod.exportSessionToJsonl(
        session.sessionManager,
        join(dir, "session.jsonl")
      );
      const raw = await readFile(jsonlPath, "utf8");
      const jsonl = raw.split("\n").map(safeEntry).join("\n");
      // Pi renders HTML from its original session. Render the masked projection
      // instead when any entry required redaction.
      if (jsonl !== raw) return { jsonl, html: fallbackExport(session).html };
      const htmlPath = await htmlMod.exportSessionToHtml(
        session.sessionManager,
        session.state,
        { outputPath: join(dir, "session.html") }
      );
      const html =
        htmlPath.includes("<") && !existsSync(htmlPath)
          ? htmlPath
          : await readFile(htmlPath, "utf8");
      return { jsonl, html };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  } catch {
    return fallbackExport(session);
  }
}
