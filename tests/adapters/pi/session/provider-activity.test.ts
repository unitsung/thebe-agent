import { SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { loadPiSdk } from "../../../../src/adapters/pi/sdk/load-pi.ts";
import {
  createProviderObserver,
  providerActivityFor,
} from "../../../../src/adapters/pi/session/provider-activity.ts";

it("keeps only live provider counters and the time to the first visible text", async () => {
  const sdk = await loadPiSdk();
  const manager = SessionManager.inMemory();
  const observe = createProviderObserver(manager);
  async function install() {
    const extension = await sdk.loadExtensionFromFactory(
      observe,
      process.cwd(),
      sdk.createEventBus(),
      sdk.createExtensionRuntime()
    );
    return (type: string, event = {}) => {
      for (const handler of extension.handlers.get(type) ?? [])
        handler({ type, ...event });
    };
  }
  const emit = await install();
  const clock = vi.spyOn(performance, "now").mockReturnValue(5);
  try {
    emit("turn_start");
    emit("after_provider_response", { status: 429, headers: { secret: "x" } });
    emit("after_provider_response", { status: 503 });
    emit("after_provider_response", { status: 200 });
    for (const part of [
      { type: "thinking_delta", delta: "private" },
      { type: "text_delta", delta: "" },
      { type: "text_delta", delta: " " },
    ])
      emit("message_update", { assistantMessageEvent: part });
    clock.mockReturnValue(42);
    const text = {
      assistantMessageEvent: { type: "text_delta", delta: "secret" },
    };
    emit("message_update", text);
    clock.mockReturnValue(99);
    emit("message_update", text);
    emit("turn_end");
    const first = providerActivityFor(manager);
    expect(first).toEqual({
      responses: 3,
      errors: 2,
      rateLimited: 1,
      lastStatus: 200,
      lastFirstTextMs: 37,
    });
    const next = await install();
    next("turn_start");
    next("after_provider_response", { status: 204 });
    next("turn_end");
    next("message_update", text);
    expect(providerActivityFor(manager)).toEqual({
      responses: 4,
      errors: 2,
      rateLimited: 1,
      lastStatus: 204,
    });
    expect(first?.responses).toBe(3);
    expect(providerActivityFor(SessionManager.inMemory())).toBeUndefined();
  } finally {
    clock.mockRestore();
  }
});
