import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createThebeAgent } from "../../src/agent/index.ts";
import { createControlApi } from "../../src/agent/control/service.ts";
import { createPolicyEngine } from "../../src/agent/security/policy/policy-engine.ts";
import type { CreateRuntimeSessionOptions } from "../../src/agent/runtime/index.ts";
import { createFakeRuntime } from "../support/runtime/index.ts";
import {
  rememberedDecision,
  rememberedPermissionKey,
} from "../../src/agent/security/permissions.ts";

describe("service API session integration", () => {
  it("pauses an API write, resumes after approval, and observes the resulting task in the same conversation", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "tools", calls: [{ name: "service_discover", args: {} }] },
      {
        kind: "tools",
        calls: [
          {
            name: "service_read",
            args: {
              service: "openlist",
              method: "POST",
              path: "/api/fs/list",
              body: { path: "/" },
            },
          },
        ],
      },
      {
        kind: "tools",
        calls: [
          {
            name: "service_write",
            args: {
              service: "openlist",
              method: "POST",
              path: "/api/fs/copy",
              body: {
                src_dir: "/cloud",
                dst_dir: "/local",
                names: ["movie.mkv"],
              },
            },
          },
        ],
      },
      {
        kind: "tools",
        calls: [
          {
            name: "service_read",
            args: {
              service: "openlist",
              method: "GET",
              path: "/api/task/copy/done",
            },
          },
        ],
      },
      { kind: "text", text: "Verified completed task" },
    ]);
    const paths: string[] = [];
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: {
        async listContainers() {
          return [];
        },
        async inspectContainer() {
          throw new Error("unused");
        },
        async getContainerLogs() {
          return "";
        },
        async getStatusSummary() {
          return {
            totalContainers: 0,
            runningContainers: 0,
            pausedContainers: 0,
            exitedContainers: 0,
            lastUpdated: 0,
          };
        },
      },
      serviceAPIProviders: [
        {
          id: "openlist",
          catalog: () => ({}),
          async request(input) {
            paths.push(input.path);
            return { code: 200, data: [] };
          },
        },
      ],
    });
    const pending = agent.prompt(
      "Download the selected file to local storage and verify the task"
    );
    await vi.waitFor(() =>
      expect(agent.pendingPermissionIds()).toHaveLength(1)
    );
    expect(paths).toEqual(["/api/fs/list"]);
    const permissionId = agent.pendingPermissionIds()[0]!;
    await agent.resolvePermission(agent.lastThebeSessionId()!, permissionId, {
      response: "allow",
    });
    expect((await pending).text).toBe("Verified completed task");
    expect(paths).toEqual([
      "/api/fs/list",
      "/api/fs/copy",
      "/api/task/copy/done",
    ]);
  });
  it("keeps coding tools alongside API discovery, gates writes, and rejects direct control-plane writes", async () => {
    const fake = createFakeRuntime();
    const creates: Array<Parameters<typeof fake.runtime.createSession>[0]> = [];
    const request = vi.fn().mockResolvedValue({ code: 200, data: [] });
    const agent = createThebeAgent({
      runtime: {
        ...fake.runtime,
        async createSession(options) {
          creates.push(options);
          return fake.runtime.createSession(options);
        },
      },
      provider: {
        async listContainers() {
          return [];
        },
        async inspectContainer() {
          throw new Error("unused");
        },
        async getContainerLogs() {
          return "";
        },
        async getStatusSummary() {
          return {
            totalContainers: 0,
            runningContainers: 0,
            pausedContainers: 0,
            exitedContainers: 0,
            lastUpdated: 0,
          };
        },
      },
      serviceAPIProviders: [
        {
          id: "openlist",
          catalog: async () => ({ documentation: "https://fox.oplist.org/" }),
          request,
        },
      ],
    });
    await agent.createSession();
    expect(creates[0]!.builtinTools).toEqual(
      expect.arrayContaining(["bash", "read", "edit", "write"])
    );
    expect(creates[0]!.customTools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "service_discover",
        "service_read",
        "service_write",
      ])
    );
    expect(creates[0]!.toolsRequiringApproval).toContain("service_write");
    // The list is made from the tools: the ones that change something ask, the reads do not.
    expect(creates[0]!.toolsRequiringApproval).not.toContain("service_read");
    expect(creates[0]!.toolsRequiringApproval).not.toContain(
      "service_discover"
    );
    expect(await agent.listCapabilities()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "service_discover",
          permission: "read",
        }),
        expect.objectContaining({ name: "service_read", permission: "read" }),
        expect.objectContaining({
          name: "service_write",
          permission: "confirm",
        }),
      ])
    );
    expect(await agent.invokeTool("service_discover", {})).toContain(
      "openlist"
    );
    expect(await agent.invokeTool("service_discover", {})).toContain(
      "https://fox.oplist.org/"
    );
    await agent.invokeTool("service_read", {
      service: "openlist",
      method: "POST",
      path: "/api/fs/list",
      body: { path: "/" },
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ readOnly: true, body: { path: "/" } })
    );
    await expect(
      agent.invokeTool("service_write", {
        service: "openlist",
        method: "POST",
        path: "/api/fs/copy",
      })
    ).rejects.toThrow("runtime approval");
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("remembering approval for one API operation does not approve every future operation", () => {
    const copy = {
      toolName: "service_write",
      args: {
        service: "openlist",
        method: "POST",
        path: "/api/fs/copy",
        body: { names: ["first"] },
      },
    };
    const remove = {
      toolName: "service_write",
      args: {
        service: "openlist",
        method: "POST",
        path: "/api/fs/remove",
        body: { names: ["first"] },
      },
    };
    const key = rememberedPermissionKey(copy, "allow");
    expect(key).not.toBe("service_write");
    expect(rememberedDecision({ [key]: "allow" }, copy)).toBe("allow");
    expect(rememberedDecision({ [key]: "allow" }, remove)).toBeUndefined();
  });

  it("runs testModel probes strictly inMemory without creating persistent sessions", async () => {
    const fake = createFakeRuntime();
    const creates: CreateRuntimeSessionOptions[] = [];
    const agent = createThebeAgent({
      runtime: {
        ...fake.runtime,
        async createSession(input) {
          creates.push(input);
          return fake.runtime.createSession(input);
        },
      },
      provider: {
        async listContainers() {
          return [];
        },
        async inspectContainer() {
          throw new Error("unused");
        },
        async getContainerLogs() {
          return "";
        },
        async getStatusSummary() {
          return {
            totalContainers: 0,
            runningContainers: 0,
            pausedContainers: 0,
            exitedContainers: 0,
            lastUpdated: 0,
          };
        },
      },
    });

    const probe = await agent.testModel({
      providerId: "fake",
      modelId: "fake-1",
    });
    expect(probe.text).toBe("ok");
    expect(creates).toHaveLength(1);
    expect(creates[0]?.inMemory).toBe(true);
    expect(await agent.listSessions()).toEqual([]);
    expect(await fake.runtime.listSessions()).toEqual([]);
  });

  it("isolates policy run keys and cleans them up across concurrent /mcp base tool calls", async () => {
    const beginKeys: Array<string | undefined> = [];
    const endKeys: Array<string | undefined> = [];
    const beforeRunKeys: Array<string | undefined> = [];
    const policy = createPolicyEngine({
      now: () => new Date("2026-12-15T10:00:00Z"),
      allowedToolNames: ["container_list"],
    });
    const trackedPolicy = {
      ...policy,
      beginRun(runKey?: string) {
        beginKeys.push(runKey);
        policy.beginRun(runKey);
      },
      endRun(runKey?: string) {
        endKeys.push(runKey);
        policy.endRun(runKey);
      },
      async beforeToolCall(context: {
        toolCall: { name: string };
        runKey?: string;
      }) {
        beforeRunKeys.push(context.runKey);
        return policy.beforeToolCall(context);
      },
    };

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });
    let invocation = 0;

    const fake = createFakeRuntime();
    const control = createControlApi({
      options: {
        runtime: fake.runtime,
        provider: {
          async listContainers() {
            return [];
          },
          async inspectContainer() {
            throw new Error("unused");
          },
          async getContainerLogs() {
            return "";
          },
          async getStatusSummary() {
            return {
              totalContainers: 0,
              runningContainers: 0,
              pausedContainers: 0,
              exitedContainers: 0,
              lastUpdated: 0,
            };
          },
        },
      },
      policy: trackedPolicy,
      baseTools: () => [
        {
          name: "container_list",
          label: "container_list",
          description: "List containers",
          parameters: {},
          execute: async () => {
            invocation += 1;
            if (invocation === 1) {
              firstEntered();
              await firstGate;
            }
            return { content: [{ type: "text", text: "[]" }], details: {} };
          },
        },
      ],
      mcp: {
        listTools: async () => [],
        invokeTool: async () => undefined,
      },
      now: () => new Date("2026-12-15T10:00:00Z"),
      listMetas: async () => [],
      openSession: async () => {
        throw new Error("unused");
      },
    } as unknown as Parameters<typeof createControlApi>[0]);

    const first = control.invokeTool("container_list", {});
    await enteredPromise;
    const second = control.invokeTool("container_list", {});
    await second;
    releaseFirst();
    await first;

    expect(beginKeys).toHaveLength(2);
    expect(beginKeys[0]).toBeTruthy();
    expect(beginKeys[1]).toBeTruthy();
    expect(beginKeys[0]).not.toBe(beginKeys[1]);
    expect(beforeRunKeys).toEqual(beginKeys);
    expect(endKeys).toEqual(
      expect.arrayContaining([beginKeys[0], beginKeys[1]])
    );

    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-audit-runkey-"));
    const auditPath = join(dir, "audit.jsonl");
    let holdConcurrent!: () => void;
    const concurrentGate = new Promise<void>((resolve) => {
      holdConcurrent = resolve;
    });
    let firstListed!: () => void;
    const listedStarted = new Promise<void>((resolve) => {
      firstListed = resolve;
    });
    let callNum = 0;
    const agent = createThebeAgent({
      runtime: fake.runtime,
      auditPath,
      provider: {
        async listContainers() {
          callNum += 1;
          if (callNum === 1) {
            firstListed();
            await concurrentGate;
          }
          return [];
        },
        async inspectContainer() {
          throw new Error("unused");
        },
        async getContainerLogs() {
          return "";
        },
        async getStatusSummary() {
          return {
            totalContainers: 0,
            runningContainers: 0,
            pausedContainers: 0,
            exitedContainers: 0,
            lastUpdated: 0,
          };
        },
      },
    });
    const callA = agent.invokeTool("container_list", {});
    await listedStarted;
    const callB = agent.invokeTool("container_list", {});
    await callB;
    holdConcurrent();
    await callA;

    const auditRows = (await agent.listAudit({ method: "container_list" }))
      .entries;
    expect(auditRows).toHaveLength(2);
    expect(auditRows[0]?.sessionId).toMatch(/^mcp:/);
    expect(auditRows[1]?.sessionId).toMatch(/^mcp:/);
    expect(auditRows[0]?.sessionId).not.toBe(auditRows[1]?.sessionId);
  });
});
