import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createActivityStore } from "../../../../src/agent/activity/store.ts";
import {
  CONTAINER_RESTART_METADATA,
  ProviderError,
  type ContainerDetail,
  type ContainerInfoProvider,
} from "../../../../src/agent/capabilities/containers.ts";
import { createThebeAgent } from "../../../../src/agent/create.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import { createActionApi } from "../../../../src/agent/capabilities/action/service.ts";
import {
  decide,
  createPolicyRunState,
} from "../../../../src/agent/security/policy-engine.ts";

function embyDetail(state: string): ContainerDetail {
  return {
    id: "ctr-emby",
    name: "emby",
    image: "emby/embyserver:4.8",
    state,
    config: { labels: { "com.docker.compose.service": "emby" } },
    networkSettings: {
      ports: {
        "8096/tcp": [{ HostIp: "0.0.0.0", HostPort: "8096" }],
      },
    },
  };
}

function provider(opts: {
  state?: string;
  restart?: () => Promise<void>;
}): ContainerInfoProvider & { restarts: number } {
  let state = opts.state ?? "exited";
  const box = {
    restarts: 0,
    listContainers: async () => [],
    inspectContainer: async () => embyDetail(state),
    getContainerLogs: async () => "ok",
    getStatusSummary: async () => ({
      totalContainers: 1,
      runningContainers: state === "running" ? 1 : 0,
      pausedContainers: 0,
      exitedContainers: state === "exited" ? 1 : 0,
      lastUpdated: 1,
    }),
    restartContainer: async () => {
      box.restarts += 1;
      if (opts.restart) await opts.restart();
      else state = "running";
    },
  };
  return box;
}

const resource = {
  kind: "container" as const,
  id: "ctr-emby",
  name: "emby",
  provider: "arcane" as const,
};

describe("container_restart policy metadata", () => {
  it("is write, disruptive, and approval-required from code", () => {
    expect(CONTAINER_RESTART_METADATA).toEqual({
      effect: "write",
      risk: "disruptive",
      approval: "required",
      permission: "confirm",
    });
    const decision = decide({
      toolName: "container_restart",
      runState: createPolicyRunState(),
      maxToolCalls: 50,
      maxBlocks: 3,
    });
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.reason).toMatch(/approval/);
    }
  });
});

describe("approved restart action", () => {
  it("rejects execution without on-device approval", async () => {
    const boxes = provider({});
    const api = createActionApi({
      now: () => new Date("2026-09-17T00:00:00Z"),
      provider: boxes,
    });
    const receipt = await api.executeApprovedAction({
      actionId: "container_restart",
      resource,
      approval: { approved: false },
      idempotencyKey: "deny-1",
    });
    expect(receipt.action.status).toBe("rejected");
    expect(receipt.approval.approved).toBe(false);
    expect(receipt.approval.capability.approval).toBe("required");
    expect(receipt.verification.status).toBe("skipped");
    expect(boxes.restarts).toBe(0);
  });

  it("writes an activity record for rejected and successful outcomes", async () => {
    const store = createActivityStore({
      now: () => new Date("2026-09-17T00:00:00Z"),
    });
    const boxes = provider({});
    const api = createActionApi({
      now: () => new Date("2026-09-17T00:00:00Z"),
      provider: boxes,
      activityStore: store,
    });
    await api.executeApprovedAction({
      actionId: "container_restart",
      resource,
      approval: { approved: false },
      idempotencyKey: "deny-activity",
    });
    await api.executeApprovedAction({
      actionId: "container_restart",
      resource,
      approval: { approved: true },
      idempotencyKey: "ok-activity",
    });
    const listed = await api.listActivity();
    expect(listed.map((item) => item.status).sort()).toEqual([
      "rejected",
      "succeeded",
    ]);
  });

  it("restarts, verifies running, and probes Emby when available", async () => {
    const boxes = provider({});
    const api = createActionApi({
      now: () => new Date("2026-09-17T00:00:00Z"),
      provider: boxes,
      probe: async (url) => {
        expect(url).toContain(":8096");
        return { ok: true, status: 200 };
      },
    });
    const receipt = await api.executeApprovedAction({
      actionId: "container_restart",
      resource,
      approval: {
        approved: true,
        approvedAt: "2026-09-17T00:00:00Z",
        client: "ios",
      },
      idempotencyKey: "ok-1",
    });
    expect(boxes.restarts).toBe(1);
    expect(receipt.action.status).toBe("succeeded");
    expect(receipt.verification.status).toBe("passed");
    expect(receipt.verification.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "container.state",
          ok: true,
          actual: "running",
        }),
        expect.objectContaining({ id: "emby_health", ok: true }),
      ])
    );
    expect(receipt.tokenUsed).toBe(false);
  });

  it("records verification failure when state is not running", async () => {
    const boxes = provider({
      restart: async () => undefined,
    });
    const api = createActionApi({ now: () => new Date(), provider: boxes });
    const receipt = await api.executeApprovedAction({
      actionId: "container_restart",
      resource,
      approval: { approved: true },
      idempotencyKey: "verify-fail",
    });
    expect(receipt.action.status).toBe("succeeded");
    expect(receipt.verification.status).toBe("failed");
    expect(receipt.verification.checks[0]).toEqual(
      expect.objectContaining({
        id: "container.state",
        ok: false,
        actual: "exited",
      })
    );
  });

  it("maps provider unavailability without executing verification inventing facts", async () => {
    const boxes = provider({
      restart: async () => {
        throw new ProviderError("UNREACHABLE", "Arcane is down");
      },
    });
    const api = createActionApi({ now: () => new Date(), provider: boxes });
    const receipt = await api.executeApprovedAction({
      actionId: "container_restart",
      resource,
      approval: { approved: true },
      idempotencyKey: "down-1",
    });
    expect(receipt.action.status).toBe("provider_unavailable");
    expect(receipt.verification.checks).toEqual([]);
  });

  for (const status of ["succeeded", "failed", "rejected"]) {
    it(`shares one ${status} receipt across overlapping retries and replay`, async () => {
      const boxes = provider({
        restart:
          status === "failed"
            ? async () => {
                throw new Error("timeout");
              }
            : undefined,
      });
      const now = () => new Date();
      const options = {
        now,
        provider: boxes,
        activityStore: createActivityStore({ now }),
      };
      const api = createActionApi(options);
      const request = {
        actionId: "container_restart",
        resource,
        approval: { approved: status !== "rejected" },
        idempotencyKey: "same",
      };
      const [first, retry] = await Promise.all([
        api.executeApprovedAction(request),
        api.executeApprovedAction({ ...request, idempotencyKey: " same " }),
      ]);
      const replay = await api.executeApprovedAction(request);
      const restored =
        await createActionApi(options).executeApprovedAction(request);

      expect(boxes.restarts).toBe(status === "rejected" ? 0 : 1);
      expect(first.action.status).toBe(status);
      expect(retry).toEqual(first);
      expect(replay).toEqual(first);
      expect(restored.receiptId).toBe(first.receiptId);
    });
  }

  it("keeps concurrent restarts for different keys or containers separate", async () => {
    const boxes = provider({});
    const api = createActionApi({ now: () => new Date(), provider: boxes });
    const request = {
      actionId: "container_restart",
      resource,
      approval: { approved: true },
      idempotencyKey: "one",
    };
    const results = await Promise.all([
      api.executeApprovedAction(request),
      api.executeApprovedAction({ ...request, idempotencyKey: "two" }),
      api.executeApprovedAction({
        ...request,
        resource: { ...resource, id: "other" },
      }),
    ]);
    expect(boxes.restarts).toBe(3);
    expect(new Set(results.map((r) => r.receiptId)).size).toBe(3);
  });

  it("allows retry when the receipt lookup failed before dispatch", async () => {
    const boxes = provider({});
    const now = () => new Date();
    const store = createActivityStore({ now });
    let unavailable = true;
    const api = createActionApi({
      now,
      provider: boxes,
      activityStore: {
        ...store,
        async getByIdempotency(key) {
          if (unavailable) throw new Error("store offline");
          return store.getByIdempotency(key);
        },
      },
    });
    const request = {
      actionId: "container_restart",
      resource,
      approval: { approved: true },
    };
    await expect(api.executeApprovedAction(request)).rejects.toThrow(
      "store offline"
    );
    expect(boxes.restarts).toBe(0);
    unavailable = false;
    const retry = await api.executeApprovedAction(request);
    expect(retry.action.status).toBe("succeeded");
    expect(boxes.restarts).toBe(1);
  });
});

describe("agent invokeTool cannot bypass approval", () => {
  it("refuses container_restart on the MCP/tool path", async () => {
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: provider({}),
    });
    await expect(
      agent.invokeTool("container_restart", { id: "ctr-emby" })
    ).rejects.toThrow(/approval/);
  });
});

it("persists a replay fence before touching the provider, then replaces it with the final receipt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thebe-action-"));
  let signal!: () => void, release!: () => void;
  const entered = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const box = provider({
    state: "running",
    restart: () => {
      signal();
      return blocked;
    },
  });
  const now = () => new Date();
  const boot = () =>
    createActionApi({
      now,
      provider: box,
      activityStore: createActivityStore({ dir, now }),
    });
  const request = {
    resource,
    actionId: "container_restart",
    approval: { approved: true },
    idempotencyKey: "same",
  };
  try {
    const original = boot().executeApprovedAction(request);
    await entered;
    const replay = await boot().executeApprovedAction(request);
    expect(replay.action.outcomeUncertain).toBe(true);
    release();
    const final = await original;
    expect(final.action.status).toBe("succeeded");
    expect(final.receiptId).toBe(replay.receiptId);
    expect((await boot().executeApprovedAction(request)).action).toEqual(
      final.action
    );
    expect(box.restarts).toBe(1);
    const invalid = join(dir, "file");
    await writeFile(invalid, "x");
    const api = createActionApi({
      now,
      provider: box,
      activityStore: createActivityStore({ dir: invalid, now }),
    });
    expect((await api.executeApprovedAction(request)).error).toBe(
      "reservation_failed"
    );
    expect(box.restarts).toBe(1);
  } finally {
    release();
    await rm(dir, { recursive: true, force: true });
  }
});
