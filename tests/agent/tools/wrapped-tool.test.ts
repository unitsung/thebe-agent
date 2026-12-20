import { describe, expect, it } from "vitest";
import { wrapCustomTools } from "../../../src/agent/tools/wrapped-tool.ts";
import { parseCapabilityResult } from "../../../src/agent/capabilities/misc.ts";
import { createPolicyEngine } from "../../../src/agent/security/policy/policy-engine.ts";
import type { CustomToolDefinition } from "../../../src/agent/runtime/index.ts";

const policyFor = (...names: string[]) =>
  createPolicyEngine({ now: () => new Date(), allowedToolNames: names });

function tool(
  name: string,
  execute: CustomToolDefinition["execute"]
): CustomToolDefinition {
  return {
    name,
    label: name,
    description: "",
    parameters: {},
    execute,
  } as CustomToolDefinition;
}

describe("wrapped custom tools", () => {
  it("reports and audits a redacted failure even if the provider throws before returning a promise", async () => {
    const events: { result: string; redactionFired: boolean }[] = [];
    const [read] = wrapCustomTools(
      [
        tool("read_rows", () => {
          throw new Error("failed: token=first,secretTail");
        }),
      ],
      {
        policy: policyFor("read_rows"),
        audit: { append: async (row: never) => void events.push(row) } as never,
      }
    );
    const result = await read!.execute("1", {});
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("token=***REDACTED***") }],
    });
    expect(JSON.stringify(result)).not.toContain("secretTail");
    expect(events).toMatchObject([{ result: "error", redactionFired: true }]);
  });

  it("returns a JSON omission marker when even a single redacted record cannot fit", async () => {
    const [read] = wrapCustomTools(
      [
        tool("read_rows", async () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({ notes: "long".repeat(1000), apiKey: 123 }),
            },
          ],
        })),
      ],
      { policy: policyFor("read_rows"), modelResultLimit: 100 }
    );
    const result = await read!.execute("1", {});
    expect(parseCapabilityResult(result.content[0]!.text)).toMatchObject({
      truncated: true,
    });
  });

  it("redacts structured details before returning to either runtime and records the redaction", async () => {
    const auditRows: { redactionFired: boolean; summary?: string }[] = [];
    const details = {
      rows: [
        {
          bypass: false,
          idempotencyKey: "write-7",
          accessToken: { nested: ["detailsTail"] },
          note: "Authorization: Bearer detailsTail==\r\nCookie: session=test; token2=detailsTail\nOK",
        },
      ],
    };
    const [write] = wrapCustomTools(
      [
        tool("service_write", async () => ({
          content: [{ type: "text", text: "done" }],
          details,
        })),
      ],
      {
        policy: policyFor("service_write"),
        audit: {
          append: async (row: never) => void auditRows.push(row),
        } as never,
        summarizeCall: () => true,
      }
    );
    const result = await write!.execute("1", {
      password: "one argTail",
      client_secret: ["argTail"],
    });
    expect(result.details).toMatchObject({
      rows: [
        {
          bypass: false,
          idempotencyKey: "write-7",
          accessToken: "***REDACTED***",
          note: "Authorization: ***REDACTED***\r\nCookie: ***REDACTED***\nOK",
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("detailsTail");
    expect(auditRows[0]?.redactionFired).toBe(true);
    expect(JSON.parse(auditRows[0]!.summary!)).toEqual({
      password: "***REDACTED***",
      client_secret: "***REDACTED***",
    });
  });

  it("aborts a tool that outlives the watchdog and reports the timeout once", async () => {
    let sawAbort = false;
    let finished = false;
    const [slow] = wrapCustomTools(
      [
        tool("slow", async (_id, _params, signal) => {
          signal?.addEventListener("abort", () => (sawAbort = true));
          await new Promise((resolve) => setTimeout(resolve, 150));
          finished = true;
          return { content: [{ type: "text", text: "late" }], details: {} };
        }),
      ],
      { policy: policyFor("slow"), toolWatchdogMs: 30 }
    );
    const result = await slow!.execute("1", {}, new AbortController().signal);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("watchdog timeout");
    expect(result.details).toMatchObject({ watchdogTimeout: true });
    expect(sawAbort).toBe(true);
    // The tool may still finish on its own; what matters is that it was told to stop.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(finished).toBe(true);
  });

  it("passes the runtime's abort on to the tool", async () => {
    let sawAbort = false;
    const parent = new AbortController();
    const [wait] = wrapCustomTools(
      [
        tool("wait", async (_id, _params, signal) => {
          await new Promise<void>((resolve) => {
            const stop = () => {
              sawAbort = true;
              resolve();
            };
            // The abort may already have happened by the time the tool starts.
            if (signal?.aborted) stop();
            else signal?.addEventListener("abort", stop, { once: true });
          });
          return { content: [{ type: "text", text: "stopped" }], details: {} };
        }),
      ],
      { policy: policyFor("wait") }
    );
    const pending = wait!.execute("1", {}, parent.signal);
    parent.abort();
    await pending;
    expect(sawAbort).toBe(true);
  });

  it("does not leave an unhandled rejection when a timed-out tool fails later", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", record);
    try {
      const [flaky] = wrapCustomTools(
        [
          tool("flaky", async () => {
            await new Promise((resolve) => setTimeout(resolve, 80));
            throw new Error("failed after the watchdog");
          }),
        ],
        { policy: policyFor("flaky"), toolWatchdogMs: 20 }
      );
      await flaky!.execute("1", {}, new AbortController().signal);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });

  it("returns a normal result unchanged when no watchdog fires", async () => {
    const [fast] = wrapCustomTools(
      [
        tool("fast", async () => ({
          content: [{ type: "text", text: "ok" }],
          details: {},
        })),
      ],
      { policy: policyFor("fast"), toolWatchdogMs: 1000 }
    );
    const result = await fast!.execute("1", {}, new AbortController().signal);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]!.text).toContain("ok");
  });

  it("says in the audit record what a call that changes something was, redacted, and not for a read", async () => {
    const appended: Array<{
      method: string;
      summary?: string;
      redactionFired: boolean;
    }> = [];
    const audit = {
      append: async (row: never) => void appended.push(row),
    } as never;
    const ok = async () => ({
      content: [{ type: "text" as const, text: "ok" }],
      details: {},
    });
    const [write, read] = wrapCustomTools(
      [tool("service_write", ok), tool("service_read", ok)],
      {
        policy: policyFor("service_write", "service_read"),
        audit,
        summarizeCall: (name) => name === "service_write",
      }
    );
    const args = {
      service: "docker",
      method: "POST",
      path: "/containers/emby/restart",
      note: "Authorization: Bearer abcdefghijklmnop",
    };
    await write!.execute("1", args, new AbortController().signal);
    await read!.execute("2", args, new AbortController().signal);
    expect(appended[0]!.summary).toContain("/containers/emby/restart");
    expect(appended[0]!.summary).not.toContain("abcdefghijklmnop");
    expect(appended[0]!.redactionFired).toBe(true);
    expect(appended[1]!.summary).toBeUndefined();
  });
});
