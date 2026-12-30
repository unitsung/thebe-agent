import {
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import type { PiSession } from "../../../../src/adapters/pi/session/pi-tools.ts";
import { wrapSession } from "../../../../src/adapters/pi/session/wrap-session.ts";

function inspect(manager: SessionManager) {
  const settings = SettingsManager.inMemory({
    compaction: {
      modelOverrides: { "local/small": { reserveTokens: 500 } },
    },
  });
  let emit!: (event: unknown) => void;
  const session = {
    sessionId: manager.getSessionId(),
    sessionManager: manager,
    settingsManager: settings,
    model: { provider: "local", id: "small" },
    get autoCompactionEnabled() {
      return settings.getCompactionEnabled();
    },
    subscribe(listener: typeof emit) {
      emit = listener;
      return () => {};
    },
    getContextUsage: () => ({ tokens: 3600, contextWindow: 4096 }),
  };
  const runtime = wrapSession(
    session as unknown as PiSession,
    { customTools: [] },
    undefined,
    () => undefined
  );
  return {
    settings,
    emit,
    read: async () => (await runtime.getContextUsage()).compaction,
  };
}

it("restores the last compaction on the selected branch only", async () => {
  const manager = SessionManager.inMemory();
  const root = manager.appendMessage({
    role: "user",
    content: "hello",
    timestamp: 1,
  });
  manager.appendCompaction("summary", root, 100);
  const entry = manager.getBranch().at(-1)!;
  const { read, emit } = inspect(manager);
  expect((await read()).lastCompactedAt).toBe(entry.timestamp);
  emit({ type: "compaction_end", aborted: false });
  manager.branch(root);
  expect((await read()).lastCompactedAt).toBeUndefined();
  emit({ type: "compaction_end", aborted: true });
  expect((await read()).lastCompactedAt).toBeUndefined();
  manager.branch(entry.id);
  expect((await read()).lastCompactedAt).toBe(entry.timestamp);
});

it("skips invalid timestamps and reads legacy milliseconds", async () => {
  const manager = SessionManager.inMemory();
  const root = manager.appendMessage({
    role: "user",
    content: "hello",
    timestamp: 1,
  });
  for (const timestamp of [1000, "invalid", 1e20]) {
    manager.appendCompaction("summary", root, 100);
    Object.assign(manager.getBranch().at(-1)!, { timestamp });
  }
  expect((await inspect(manager).read()).lastCompactedAt).toBe(
    "1970-01-01T00:00:01.000Z"
  );
});

it("uses the model's compaction reserve only while auto compaction is enabled", async () => {
  const { read, settings } = inspect(SessionManager.inMemory());
  expect(await read()).toMatchObject({ enabled: true, nearThreshold: true });
  settings.setCompactionEnabled(false);
  expect(await read()).toMatchObject({ enabled: false, nearThreshold: false });
});
