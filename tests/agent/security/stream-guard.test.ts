import { describe, expect, it, vi } from "vitest";
import { createStreamGuard } from "../../../src/agent/security/stream-guard.ts";

describe("StreamGuard", () => {
  it("does not re-arm a settled watchdog or abort again when late events arrive", async () => {
    vi.useFakeTimers();
    try {
      const events: string[] = [];
      const guard = createStreamGuard({
        ttfbMs: 10,
        idleMs: 10,
        watchdogMs: 15,
        abort: async () => {
          guard.noteContent();
          guard.notifyAgentEnd();
        },
        onEvent: (kind) => events.push(kind),
      });
      guard.beginRun();
      guard.armTtfb();
      await vi.advanceTimersByTimeAsync(100);
      expect(guard.timeoutKind()).toBe("ttfb_timeout");
      expect(events).toEqual(["ttfb_timeout"]);
      guard.beginRun();
      expect(guard.timeoutKind()).toBeUndefined();
      guard.armTtfb();
      guard.noteContent();
      await vi.advanceTimersByTimeAsync(100);
      expect(events).toEqual(["ttfb_timeout", "idle_timeout"]);
      guard.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  it("aborts on TTFB timeout and records ttfb_timeout", async () => {
    const abort = vi.fn();
    const events: string[] = [];
    const guard = createStreamGuard({
      ttfbMs: 20,
      idleMs: 1000,
      watchdogMs: 1000,
      abort,
      onEvent: (k) => events.push(k),
    });
    guard.beginRun();
    guard.armTtfb();
    await new Promise((r) => setTimeout(r, 60));
    expect(abort).toHaveBeenCalledTimes(1);
    expect(events).toContain("ttfb_timeout");
    guard.dispose();
  });

  it("idle timeout fires after first content then silence", async () => {
    const abort = vi.fn();
    const events: string[] = [];
    const guard = createStreamGuard({
      ttfbMs: 1000,
      idleMs: 20,
      watchdogMs: 1000,
      abort,
      onEvent: (k) => events.push(k),
    });
    guard.beginRun();
    guard.armTtfb();
    guard.noteContent();
    await new Promise((r) => setTimeout(r, 60));
    expect(abort).toHaveBeenCalledTimes(1);
    expect(events).toContain("idle_timeout");
    guard.dispose();
  });

  it("content resets idle so a live stream is not aborted", async () => {
    const abort = vi.fn();
    const guard = createStreamGuard({
      ttfbMs: 1000,
      idleMs: 40,
      watchdogMs: 1000,
      abort,
    });
    guard.beginRun();
    guard.armTtfb();
    guard.noteContent();
    await new Promise((r) => setTimeout(r, 20));
    guard.noteContent();
    await new Promise((r) => setTimeout(r, 20));
    guard.notifyAgentEnd();
    expect(abort).not.toHaveBeenCalled();
    guard.dispose();
  });
});
