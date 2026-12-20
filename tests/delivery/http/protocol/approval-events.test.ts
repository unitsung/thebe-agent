import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import type { ActivityRecord } from "../../../../src/agent/activity/types.ts";
import { createThebeApp } from "../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import {
  APPROVAL_EVENT_HEARTBEAT_MS,
  resetApprovalEventStreamsForTests,
} from "../../../../src/delivery/http/protocol/sse.ts";

function provider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async (id) => ({
      id,
      name: "emby",
      image: "emby/embyserver:4.8",
      state: "exited",
      config: {},
    }),
    getContainerLogs: async () => "ok",
    getStatusSummary: async () => ({
      totalContainers: 1,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 1,
      lastUpdated: 1,
    }),
    restartContainer: async () => {},
  };
}

async function createApproval(
  app: ReturnType<typeof createThebeApp>
): Promise<string> {
  const response = await app.handler.handle(
    new Request("http://127.0.0.1:8787/v1/diagnosis", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        resource: {
          kind: "container",
          id: "ctr-emby",
          name: "emby",
          provider: "arcane",
        },
      }),
    })
  );
  expect(response.status).toBe(200);
  const result = (await response.json()) as { approvalId?: string };
  expect(result.approvalId).toEqual(expect.any(String));
  return result.approvalId!;
}

function sseEvents(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  return {
    async next(): Promise<{ event: string; data: Record<string, unknown> }> {
      for (;;) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const event = block.match(/^event: (.+)$/m)?.[1];
          const data = block.match(/^data: (.+)$/m)?.[1];
          if (event && data) {
            return { event, data: JSON.parse(data) as Record<string, unknown> };
          }
          continue;
        }
        const result = await reader.read();
        if (result.done) throw new Error("approval event stream closed");
        buffer += decoder.decode(result.value, { stream: true });
      }
    },
    reader,
  };
}

describe("GET /v1/approval-events", () => {
  it("streams pending approval IDs on connect and when a new approval appears", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const firstApprovalId = await createApproval(app);
    const abort = new AbortController();
    const response = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/approval-events", {
        signal: abort.signal,
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const stream = sseEvents(response);
    try {
      const backfill = await stream.next();
      expect(backfill).toEqual({
        event: "approval",
        data: { id: firstApprovalId },
      });

      const nextApprovalId = await createApproval(app);
      const next = await stream.next();
      expect(next).toEqual({
        event: "approval",
        data: { id: nextApprovalId },
      });
      expect(JSON.stringify(next)).not.toContain("ctr-emby");
      expect(JSON.stringify(next)).not.toContain("Restart emby");
    } finally {
      abort.abort();
      await stream.reader.cancel();
    }
  });

  it("backfills every pending ID when the snapshot exceeds the live queue bound", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const pending = Array.from({ length: 130 }, (_, index) => ({
      id: `approval-${index}`,
    })) as ActivityRecord[];
    vi.spyOn(app.agent, "listActivity").mockResolvedValue(pending);
    const abort = new AbortController();
    const response = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/approval-events", {
        signal: abort.signal,
      })
    );

    expect(response.status).toBe(200);
    const stream = sseEvents(response);
    try {
      for (const item of pending) {
        await expect(stream.next()).resolves.toEqual({
          event: "approval",
          data: { id: item.id },
        });
      }
    } finally {
      abort.abort();
      await stream.reader.cancel();
    }
  });

  it("delivers a live burst larger than the queue bound as the reader drains", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const pending = Array.from({ length: 140 }, (_, index) => ({
      id: `new-approval-${index}`,
    })) as ActivityRecord[];
    let reads = 0;
    vi.spyOn(app.agent, "listActivity").mockImplementation(async () => {
      reads += 1;
      return reads === 1 ? [] : pending;
    });
    const abort = new AbortController();
    const response = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/approval-events", {
        signal: abort.signal,
      })
    );

    expect(response.status).toBe(200);
    const stream = sseEvents(response);
    try {
      for (const item of pending) {
        await expect(stream.next()).resolves.toEqual({
          event: "approval",
          data: { id: item.id },
        });
      }
    } finally {
      abort.abort();
      await stream.reader.cancel();
    }
  });

  it("closes when the client leaves output unread for a heartbeat interval", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const abort = new AbortController();
    vi.useFakeTimers();
    const response = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/approval-events", {
        signal: abort.signal,
      })
    );
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    try {
      const connected = await reader.read();
      expect(decoder.decode(connected.value)).toBe(": connected\n\n");

      await vi.advanceTimersByTimeAsync(APPROVAL_EVENT_HEARTBEAT_MS * 2);
      const heartbeat = await reader.read();
      expect(decoder.decode(heartbeat.value)).toBe(": heartbeat\n\n");
      await expect(reader.read()).resolves.toMatchObject({ done: true });
    } finally {
      abort.abort();
      await reader.cancel().catch(() => {});
      vi.useRealTimers();
    }
  });

  it("requires Core authentication and releases a stream slot when cancelled", async () => {
    resetApprovalEventStreamsForTests({ max: 1 });
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      token: "core-token",
    });
    const unauthenticated = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/approval-events")
    );
    expect(unauthenticated.status).toBe(401);

    const firstAbort = new AbortController();
    const first = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/approval-events", {
        headers: { "x-thebe-token": "core-token" },
        signal: firstAbort.signal,
      })
    );
    let replacementAbort: AbortController | undefined;
    let replacement: Response | undefined;
    let cancellationProbe: Response | undefined;
    let cancellationProbeAbort: AbortController | undefined;
    try {
      expect(first.status).toBe(200);

      const full = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/approval-events", {
          headers: { "x-thebe-token": "core-token" },
        })
      );
      expect(full.status).toBe(429);

      firstAbort.abort();
      replacementAbort = new AbortController();
      replacement = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/approval-events", {
          headers: { "x-thebe-token": "core-token" },
          signal: replacementAbort.signal,
        })
      );
      expect(replacement.status).toBe(200);

      await replacement.body?.cancel();
      cancellationProbeAbort = new AbortController();
      cancellationProbe = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/approval-events", {
          headers: { "x-thebe-token": "core-token" },
          signal: cancellationProbeAbort.signal,
        })
      );
      expect(cancellationProbe.status).toBe(200);
    } finally {
      firstAbort.abort();
      replacementAbort?.abort();
      cancellationProbeAbort?.abort();
      await first.body?.cancel().catch(() => {});
      await replacement?.body?.cancel().catch(() => {});
      await cancellationProbe?.body?.cancel().catch(() => {});
      resetApprovalEventStreamsForTests();
    }
  });

  it("documents the SSE response content type", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const response = await app.handler.handle(
      new Request("http://127.0.0.1:8787/openapi.json")
    );
    const document = (await response.json()) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(document.paths["/v1/approval-events"]?.get?.responses).toMatchObject(
      {
        "200": {
          content: {
            "text/event-stream": { schema: { type: "string" } },
          },
        },
      }
    );
  });
});
