import { apiOrigin } from "../../shared/api.ts";
import type { Json } from "../../shared/types.ts";

export type Progress = { text: string; tool?: string; waiting?: boolean };

// Adapted from ThebeWeb Next's session log reader. Core writes a single JSON
// data line per event. Keep partial UTF-8 sequences and lines between reads.
export async function readProgress(
  body: ReadableStream<Uint8Array>,
  update: (value: Progress) => void
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let progress: Progress = { text: "" };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (buffer + decoder.decode(value, { stream: true })).split(
        "\n"
      );
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        let event: Json;
        try {
          event = JSON.parse(line.slice(5));
        } catch {
          continue;
        }
        if (!event || typeof event !== "object") continue;
        switch (event.type) {
          case "text_delta":
            if (typeof event.text !== "string") continue;
            progress = { text: progress.text + event.text };
            break;
          case "tool_start":
            if (typeof event.toolName !== "string") continue;
            progress = { text: progress.text, tool: event.toolName };
            break;
          case "permission_requested":
            progress = { ...progress, waiting: true };
            break;
          case "tool_end":
            progress = { text: progress.text };
            break;
          case "session_end":
          case "interrupted":
          case "error":
            return;
          default:
            continue;
        }
        update(progress);
      }
    }
  } finally {
    await reader.cancel();
  }
}

export async function followMainSession(
  token: string,
  signal: AbortSignal,
  update: (value: Progress) => void
) {
  const url = apiOrigin() + "/v1/session/thebe-main/log";
  const options = {
    headers: { "X-Thebe-Token": token },
    cache: "no-store",
    redirect: "error",
  } as const;
  // Read just the cursor. Replaying old events would mix previous replies into this turn.
  const cursor = await fetch(url + "?after=" + Number.MAX_SAFE_INTEGER, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
  });
  if (!cursor.ok) return;
  const { next } = await cursor.json();
  if (!Number.isSafeInteger(next) || next < 0 || signal.aborted) return;
  void fetch(url + "?follow=true&after=" + next, { ...options, signal })
    .then((response) =>
      response.ok && response.body
        ? readProgress(response.body, update)
        : undefined
    )
    .catch(() => {
      /* The message POST still returns the final reply. */
    });
}
