import { describe, expect, it } from "vitest";
import type {
  ContainerDetail,
  ContainerInfoProvider,
} from "../../../../../src/agent/capabilities/containers.ts";
import type { ServiceAPIProvider } from "../../../../../src/agent/capabilities/service-api.ts";
import type { NavidromeProvider } from "../../../../../src/agent/capabilities/navidrome.ts";
import type { McpRegistry } from "../../../../../src/agent/extensions/mcp.ts";
import { createThebeAgent } from "../../../../../src/agent/index.ts";
import type { CreateThebeAgentOptions } from "../../../../../src/agent/interface.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createThebeHttpHandler } from "../../../../../src/delivery/http/handler.ts";
import {
  createDeviceToken,
  createTokenVerifier,
  type TokenVerifier,
} from "../../../../../src/delivery/http/access/token-store.ts";

function containers(): ContainerInfoProvider & { restarts: string[] } {
  let state = "exited";
  const box = {
    restarts: [] as string[],
    listContainers: async () => [],
    inspectContainer: async (): Promise<ContainerDetail> => ({
      id: "ctr-1",
      name: "emby",
      image: "emby/embyserver:4.8",
      state,
      config: { labels: {} },
      networkSettings: { ports: {} },
    }),
    getContainerLogs: async () => "ok",
    getStatusSummary: async () => ({
      totalContainers: 1,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 1,
      lastUpdated: 1,
    }),
    restartContainer: async (id: string) => {
      box.restarts.push(id);
      state = "running";
    },
  };
  return box;
}

function providerRegistry(calls: string[]): McpRegistry {
  const tool = (name: string, permission: "read" | "admin") => ({
    id: `mcp:radarr/${name}`,
    name: `mcp:radarr/${name}`,
    description: name,
    inputSchema: { type: "object" },
    category: "media" as const,
    permission,
    ...(permission === "admin" && {
      annotations: { destructiveHint: true },
    }),
    source: "external" as const,
    serverName: "radarr",
  });
  return {
    async listTools() {
      return [tool("list_movies", "read"), tool("delete_movie", "admin")];
    },
    async listServers() {
      return [];
    },
    async setServerEnabled(name, enabled) {
      return { name, status: enabled ? "configured" : "disabled" };
    },
    async invokeTool(name) {
      calls.push(name);
      return "done";
    },
    close() {},
  };
}

function petstore(requests: string[]): ServiceAPIProvider {
  return {
    id: "petstore",
    catalog: () => ({ operations: [] }),
    request: async (input) => {
      requests.push(`${input.method} ${input.path}`);
      return { ok: true, status: 200, body: {} };
    },
    operations: async () => [
      {
        id: "deletePet",
        method: "DELETE",
        path: "/pet/{petId}",
        readOnly: false,
        writable: true,
        parameters: [{ name: "petId", in: "path", required: true }],
      },
    ],
  };
}

function navidrome(created: string[]): NavidromeProvider {
  return {
    service: "navidrome",
    async listLibrary() {
      return { mode: "recent", albums: [] };
    },
    async search() {
      return { artists: [], albums: [], songs: [] };
    },
    async getArtist() {
      return undefined;
    },
    async getLyrics() {
      return undefined;
    },
    async getPlaybackQueue() {
      return { items: [], startIndex: 0, mode: "direct" };
    },
    async createPlaylist(input) {
      created.push(input.name);
      return undefined;
    },
    async updatePlaylist() {},
    async deletePlaylist() {},
  };
}

function setup(
  mcpWritesAllowed: boolean,
  requests: string[] = [],
  playlists: string[] = [],
  token?: TokenVerifier,
  auditPath?: string,
  approvalOptions?: Pick<
    CreateThebeAgentOptions,
    "agentStoreDir" | "mcpWritesApproval" | "mcpCallerActive" | "now"
  >
) {
  const calls: string[] = [];
  const provider = containers();
  const mcp = providerRegistry(calls);
  const repairs: unknown[] = [];
  const agent = createThebeAgent({
    runtime: createFakeRuntime().runtime,
    provider,
    mcp,
    serviceAPIProviders: [petstore(requests)],
    navidrome: navidrome(playlists),
    strmRepairProvider: {
      service: "openlist",
      async repair(input) {
        repairs.push(input);
        return { status: "repaired", summary: "repaired" };
      },
    },
    mcpWritesAllowed,
    auditPath,
    ...approvalOptions,
  });
  const handler = createThebeHttpHandler({ version: "0.1.0", agent, token });
  const call = async (
    name: string,
    args: Record<string, unknown> = {},
    bearer?: string
  ) => {
    const res = await handler.handle(
      new Request("http://127.0.0.1:8787/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(bearer && { Authorization: `Bearer ${bearer}` }),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      })
    );
    return (await res.json()) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
      error?: unknown;
    };
  };
  return { call, calls, provider, repairs, agent, handler, mcp };
}

const text = (reply: Awaited<ReturnType<ReturnType<typeof setup>["call"]>>) =>
  reply.result?.content?.[0]?.text ?? "";

describe("/mcp write tools", () => {
  it("are refused when the host turns writes off, whoever lists them", async () => {
    const { call, calls, provider, repairs } = setup(false);
    for (const [name, args] of [
      ["container_restart", { id: "ctr-1" }],
      ["mcp:radarr/delete_movie", { id: 1 }],
      ["strm_repair", { title: "Dune" }],
    ] as const) {
      const reply = await call(name, args);
      expect(reply.result?.isError, name).toBe(true);
      expect(text(reply), name).toContain("THEBE_MCP_WRITES");
    }
    expect(calls).toEqual([]);
    expect(provider.restarts).toEqual([]);
    expect(repairs).toEqual([]);
  });

  it("cannot be previewed and confirmed by the calling agent when writes are off", async () => {
    const requests: string[] = [];
    const { call } = setup(false, requests);
    for (const [name, args] of [
      ["service__petstore__deletePet", { petId: 7 }],
      ["service_confirm", { token: "t" }],
    ] as const) {
      const reply = await call(name, args);
      expect(reply.result?.isError, name).toBe(true);
      expect(text(reply), name).toContain("THEBE_MCP_WRITES");
    }
    expect(requests).toEqual([]);
  });

  it("still run a provider tool that its server marks as a read", async () => {
    const { call, calls } = setup(false);
    const reply = await call("mcp:radarr/list_movies");
    expect(reply.result?.isError).toBeUndefined();
    expect(calls).toEqual(["mcp:radarr/list_movies"]);
  });

  it("filters untrusted provider text, structuredContent and errors over raw MCP", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-redaction-"));
    const { call, mcp, agent } = setup(
      false,
      [],
      [],
      undefined,
      join(dir, "audit.jsonl")
    );
    const name = "mcp:radarr/list_movies";
    mcp.invokeTool = async () =>
      JSON.stringify({
        id: "e".repeat(40),
        hash: "sk-remote-canary",
        bypass: true,
        accessToken: ["remoteTail"],
      });
    const reply = await call(name);
    const safe = {
      id: "***REDACTED***",
      hash: "***REDACTED***",
      bypass: true,
      accessToken: "***REDACTED***",
    };
    expect(JSON.parse(text(reply))).toEqual(safe);
    expect(reply.result).toMatchObject({ structuredContent: safe });
    mcp.invokeTool = async () => {
      throw new Error("remote failed: password=one remoteTail");
    };
    const error = await call(name);
    expect(error.result?.isError).toBe(true);
    expect(text(error)).toEqual("remote failed: password=***REDACTED***");
    const audit = await agent.listAudit({ method: name });
    expect(audit.entries).toMatchObject([
      { result: "error", redactionFired: true },
      { result: "ok", redactionFired: true },
    ]);
  });

  it("run when the host enables them, and a restart leaves a receipt", async () => {
    const { call, calls, provider } = setup(true);
    const restart = await call("container_restart", { id: "ctr-1" });
    expect(restart.result?.isError).toBeUndefined();
    expect(provider.restarts).toEqual(["ctr-1"]);
    const receipt = JSON.parse(text(restart));
    expect(receipt.action.status).toBe("succeeded");
    expect(receipt.approval.source).toBe("mcp_client");

    const deleted = await call("mcp:radarr/delete_movie", { id: 1 });
    expect(deleted.result?.isError).toBeUndefined();
    expect(calls).toEqual(["mcp:radarr/delete_movie"]);
  });

  it("restart the same container again each time they are called", async () => {
    const { call, provider } = setup(true);
    await call("container_restart", { id: "ctr-1" });
    await call("container_restart", { id: "ctr-1" });
    expect(provider.restarts).toEqual(["ctr-1", "ctr-1"]);
  });

  it("let a Navidrome playlist be created unless the host turns writes off", async () => {
    const off = setup(false, [], []);
    const refused = await off.call("navidrome_playlist_create", {
      name: "Mix",
      songIds: ["s1"],
    });
    expect(refused.result?.isError).toBe(true);
    expect(text(refused)).toContain("THEBE_MCP_WRITES");

    const created: string[] = [];
    const on = setup(true, [], created);
    const done = await on.call("navidrome_playlist_create", {
      name: "Mix",
      songIds: ["s1"],
    });
    expect(done.result?.isError).toBeUndefined();
    expect(created).toEqual(["Mix"]);
  });

  it("need an id to restart a container", async () => {
    const { call, provider } = setup(true);
    const reply = await call("container_restart", {});
    expect(reply.result?.isError).toBe(true);
    expect(provider.restarts).toEqual([]);
  });
});

describe("/mcp write approvals", () => {
  it("requires an operator and dispatches an allowed request once, or never if denied", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-approval-"));
    try {
      const credential = createDeviceToken({
        configDir,
        name: "connector",
        scope: "mcp:irreversible",
      });
      expect(credential.ok).toBe(true);
      if (!credential.ok) return;
      const operator = "operator-token";
      const verifier = createTokenVerifier({
        configDir,
        env: { THEBE_TOKEN: operator },
      });
      const { call, calls, handler } = setup(
        true,
        [],
        [],
        verifier,
        undefined,
        {
          agentStoreDir: configDir,
          mcpWritesApproval: true,
        }
      );
      const tool = "mcp:radarr/delete_movie";
      const requestApproval = async (id: number) =>
        JSON.parse(text(await call(tool, { id }, credential.token)));
      const decide = (
        id: string,
        response: "allow" | "deny",
        bearer = operator
      ) =>
        handler.handle(
          new Request(`http://127.0.0.1:8787/v1/mcp-approvals/${id}/resolve`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${bearer}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ response }),
          })
        );

      const pending = await requestApproval(1);
      expect(pending.status).toBe("pending_approval");
      expect(await requestApproval(1)).toEqual(pending);
      expect(
        (await decide(pending.approvalId, "allow", credential.token)).status
      ).toBe(403);
      expect(calls).toEqual([]);
      const results = await Promise.all([
        decide(pending.approvalId, "allow"),
        decide(pending.approvalId, "allow"),
      ]);
      expect(results.map((response) => response.status).sort()).toEqual([
        200, 409,
      ]);
      const allowed = results.find((response) => response.ok)!;
      const view = (await allowed.json()) as {
        status: string;
        caller: unknown;
      };
      expect(view.status).toBe("succeeded");
      expect(view.caller).not.toHaveProperty("fingerprint");
      expect(view).not.toHaveProperty("result");
      expect(calls).toEqual([tool]);
      expect(text(await call(tool, { id: 1 }, credential.token))).toBe("done");
      expect(calls).toEqual([tool]);

      const denied = await requestApproval(2);
      expect(
        (
          (await (await decide(denied.approvalId, "deny")).json()) as {
            status: string;
          }
        ).status
      ).toBe("denied");
      expect((await requestApproval(2)).status).toBe("denied");
      expect(calls).toEqual([tool]);
    } finally {
      await rm(configDir, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it("persists the execution claim before checking the credential and never replays it on restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-approval-"));
    try {
      let release!: (active: boolean) => void;
      const active = new Promise<boolean>((resolve) => {
        release = resolve;
      });
      const options = { agentStoreDir: dir, mcpWritesApproval: true };
      const { call, agent, calls } = setup(
        true,
        [],
        [],
        createTokenVerifier({
          configDir: dir,
          env: { THEBE_TOKEN: "operator" },
        }),
        undefined,
        { ...options, mcpCallerActive: () => active }
      );
      const pending = JSON.parse(
        text(await call("mcp:radarr/delete_movie", { id: 1 }, "operator"))
      );
      const decision = agent.resolveMcpApproval(
        pending.approvalId,
        "allow",
        "operator"
      );
      try {
        const path = join(dir, "mcp-approvals", `${pending.approvalId}.json`);
        expect(JSON.parse(await readFile(path, "utf8")).status).toBe(
          "executing"
        );
        const restarted = setup(true, [], [], undefined, undefined, options);
        expect(restarted.agent.getMcpApproval(pending.approvalId)?.status).toBe(
          "unknown"
        );
        await expect(
          restarted.agent.resolveMcpApproval(
            pending.approvalId,
            "allow",
            "operator"
          )
        ).rejects.toMatchObject({ status: 409 });
        expect(restarted.calls).toEqual([]);
      } finally {
        release(false);
        await decision;
      }
      expect(agent.getMcpApproval(pending.approvalId)?.status).toBe("failed");
      expect(calls).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it("expires an unanswered request without dispatching it", async () => {
    let now = new Date("2026-01-01T00:00:00.000Z");
    const { call, agent, calls } = setup(true, [], [], undefined, undefined, {
      mcpWritesApproval: true,
      now: () => now,
    });
    const pending = JSON.parse(
      text(await call("mcp:radarr/delete_movie", { id: 1 }))
    );
    now = new Date(pending.expiresAt);
    expect(agent.getMcpApproval(pending.approvalId)?.status).toBe("expired");
    await expect(
      agent.resolveMcpApproval(pending.approvalId, "allow", "operator")
    ).rejects.toMatchObject({ status: 409 });
    expect(calls).toEqual([]);
  });
});

describe("/mcp write tools by token scope", () => {
  const read = "r".repeat(64);
  const write = "w".repeat(64);
  const full = "f".repeat(64);
  const irreversible = "i".repeat(64);

  async function withTokens(hostAllowsWrites: boolean) {
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-scope-"));
    createDeviceToken({
      configDir,
      name: "Reader",
      scope: "mcp:read",
      generate: () => read,
    });
    createDeviceToken({
      configDir,
      name: "Writer",
      scope: "mcp:write",
      generate: () => write,
    });
    createDeviceToken({
      configDir,
      name: "Cleaner",
      scope: "mcp:irreversible",
      generate: () => irreversible,
    });
    createDeviceToken({ configDir, name: "iPad", generate: () => full });
    const requests: string[] = [];
    const playlists: string[] = [];
    const box = setup(
      hostAllowsWrites,
      requests,
      playlists,
      createTokenVerifier({ configDir, env: {} })
    );
    return { ...box, requests, playlists };
  }

  it("a read token reads, and every kind of write is refused with the scope to ask for", async () => {
    const { call, calls, provider, requests, playlists, repairs } =
      await withTokens(true);
    for (const [name, args] of [
      ["container_restart", { id: "ctr-1" }],
      ["mcp:radarr/delete_movie", { id: 1 }],
      ["service__petstore__deletePet", { petId: 7 }],
      ["service_confirm", { token: "t" }],
      ["navidrome_playlist_create", { name: "Mix", songIds: ["s1"] }],
      ["strm_repair", { title: "Dune" }],
    ] as const) {
      const reply = await call(name, args, read);
      expect(reply.result?.isError, name).toBe(true);
      expect(text(reply), name).toContain("mcp:write");
    }
    expect(calls).toEqual([]);
    expect(provider.restarts).toEqual([]);
    expect(requests).toEqual([]);
    expect(playlists).toEqual([]);
    expect(repairs).toEqual([]);

    const listed = await call("mcp:radarr/list_movies", {}, read);
    expect(listed.result?.isError).toBeUndefined();
    expect(calls).toEqual(["mcp:radarr/list_movies"]);
  });

  it("a write token, and a token with no scope, can write", async () => {
    const { call, provider, repairs } = await withTokens(true);
    for (const token of [write, full]) {
      const reply = await call("container_restart", { id: "ctr-1" }, token);
      expect(reply.result?.isError, token.slice(0, 1)).toBeUndefined();
      const repaired = await call("strm_repair", { title: "Dune" }, token);
      expect(repaired.result?.isError, token.slice(0, 1)).toBeUndefined();
    }
    expect(provider.restarts).toEqual(["ctr-1", "ctr-1"]);
    expect(repairs).toHaveLength(2);
  });

  it("a write token is still refused when the host turns writes off", async () => {
    const { call, provider } = await withTokens(false);
    const reply = await call("container_restart", { id: "ctr-1" }, write);
    expect(reply.result?.isError).toBe(true);
    expect(text(reply)).toContain("THEBE_MCP_WRITES");
    expect(provider.restarts).toEqual([]);
  });

  it("a write token is refused a delete that cannot be undone, at once, naming the scope", async () => {
    const { call, calls, requests, playlists } = await withTokens(true);
    for (const [name, args] of [
      ["mcp:radarr/delete_movie", { id: 1 }],
      ["service__petstore__deletePet", { petId: 7 }],
      ["navidrome_playlist_delete", { id: "p1" }],
    ] as const) {
      const reply = await call(name, args, write);
      expect(reply.result?.isError, name).toBe(true);
      expect(text(reply), name).toContain("mcp:irreversible");
    }
    expect(calls).toEqual([]);
    expect(requests).toEqual([]);
    expect(playlists).toEqual([]);
  });

  it("an irreversible token, and a token with no scope, can run them", async () => {
    const { call, calls } = await withTokens(true);
    for (const token of [irreversible, full]) {
      const reply = await call("mcp:radarr/delete_movie", { id: 1 }, token);
      expect(reply.result?.isError, token.slice(0, 1)).toBeUndefined();
    }
    expect(calls).toEqual([
      "mcp:radarr/delete_movie",
      "mcp:radarr/delete_movie",
    ]);
  });

  it("an irreversible token is still refused while the host has writes off", async () => {
    const { call, calls } = await withTokens(false);
    const reply = await call(
      "mcp:radarr/delete_movie",
      { id: 1 },
      irreversible
    );
    expect(reply.result?.isError).toBe(true);
    expect(text(reply)).toContain("THEBE_MCP_WRITES");
    expect(calls).toEqual([]);
  });
});

describe("/mcp audit rows", () => {
  it("name the token, mark a refusal as denied, and filter by caller", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-audit-"));
    const read = "r".repeat(64);
    const write = "w".repeat(64);
    createDeviceToken({
      configDir,
      name: "Reader",
      scope: "mcp:read",
      generate: () => read,
    });
    createDeviceToken({
      configDir,
      name: "Writer",
      scope: "mcp:write",
      generate: () => write,
    });
    const auditPath = join(configDir, "audit.jsonl");
    const { call, agent } = setup(
      true,
      [],
      [],
      createTokenVerifier({ configDir, env: {} }),
      auditPath
    );

    await call("mcp:radarr/list_movies", {}, read);
    await call("container_restart", { id: "ctr-1" }, read); // refused: read token
    await call("mcp:radarr/delete_movie", { id: 1 }, write); // refused: needs mcp:irreversible

    const rows = (await agent.listAudit({ identity: "Reader" })).entries;
    expect(rows.map((r) => [r.method, r.result, r.source]).sort()).toEqual([
      ["container_restart", "denied", "mcp"],
      ["mcp:radarr/list_movies", "ok", "mcp"],
    ]);
    const writer = (await agent.listAudit({ identity: "Writer" })).entries;
    expect(writer).toHaveLength(1);
    expect(writer[0]).toMatchObject({
      method: "mcp:radarr/delete_movie",
      result: "denied",
    });
    // The row keeps a hash of the arguments, never the arguments.
    expect(JSON.stringify(writer[0])).not.toContain('"id":1');
  });
});

describe("/mcp tools/list by token scope", () => {
  const read = "r".repeat(64);
  const write = "w".repeat(64);

  async function list(token: string) {
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-list-"));
    createDeviceToken({
      configDir,
      name: "Reader",
      scope: "mcp:read",
      generate: () => read,
    });
    createDeviceToken({
      configDir,
      name: "Writer",
      scope: "mcp:write",
      generate: () => write,
    });
    const box = setup(
      true,
      [],
      [],
      createTokenVerifier({ configDir, env: {} })
    );
    const res = await box.handler.handle(
      new Request("http://127.0.0.1:8787/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    const body = (await res.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    return body.result.tools.map((tool) => tool.name);
  }

  it("a read token is not shown the write tools, a write token is", async () => {
    const readerSees = await list(read);
    expect(readerSees).toContain("mcp:radarr/list_movies");
    for (const hidden of [
      "container_restart",
      "mcp:radarr/delete_movie",
      "navidrome_playlist_create",
    ]) {
      expect(readerSees, hidden).not.toContain(hidden);
    }
    const writerSees = await list(write);
    for (const shown of [
      "container_restart",
      "mcp:radarr/delete_movie",
      "navidrome_playlist_delete",
    ]) {
      expect(writerSees, shown).toContain(shown);
    }
  });

  it("shows and invokes only the tool or service target a narrow token names", async () => {
    const targeted = "x".repeat(64);
    const requests: string[] = [];
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-target-"));
    createDeviceToken({
      configDir,
      name: "PR medic",
      scopes: [
        "mcp:service:radarr:read",
        "mcp:service:petstore:write",
        "mcp:tool:container_restart:write",
      ],
      generate: () => targeted,
    });
    const box = setup(
      true,
      requests,
      [],
      createTokenVerifier({ configDir, env: {} })
    );
    const list = await box.handler.handle(
      new Request("http://127.0.0.1:8787/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${targeted}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    const listed = (
      (await list.json()) as { result: { tools: Array<{ name: string }> } }
    ).result.tools.map((tool) => tool.name);
    expect(listed).toEqual(
      expect.arrayContaining([
        "mcp:radarr/list_movies",
        "container_restart",
        "service_confirm",
        "service_write",
      ])
    );
    expect(listed).not.toContain("container_list");
    expect(listed).not.toContain("navidrome_playlist_create");
    expect(listed).not.toContain("mcp:radarr/delete_movie");

    const inside = await box.call("mcp:radarr/list_movies", {}, targeted);
    expect(text(inside)).toBe("done");
    const outside = await box.call("container_list", {}, targeted);
    expect(outside.result?.isError).toBe(true);
    expect(text(outside)).toContain("scope");
    const write = await box.call(
      "container_restart",
      { id: "ctr-1" },
      targeted
    );
    expect(write.result?.isError).toBeUndefined();
    const serviceWrite = await box.call(
      "service_write",
      {
        service: "petstore",
        method: "POST",
        path: "/pet",
        body: { name: "Ada" },
      },
      targeted
    );
    expect(serviceWrite.result?.isError, text(serviceWrite)).toBeUndefined();
    expect(requests).toEqual(["POST /pet"]);
  });
});

describe("/mcp service_confirm", () => {
  it("cannot run a DELETE the preview's caller was not allowed to send", async () => {
    const write = "w".repeat(64);
    const full = "f".repeat(64);
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-confirm-"));
    createDeviceToken({
      configDir,
      name: "Writer",
      scope: "mcp:write",
      generate: () => write,
    });
    createDeviceToken({ configDir, name: "iPad", generate: () => full });
    const requests: string[] = [];
    const { call } = setup(
      true,
      requests,
      [],
      createTokenVerifier({ configDir, env: {} })
    );
    // A full-access caller previews the DELETE; a write-only caller then tries to confirm it.
    const preview = await call(
      "service__petstore__deletePet",
      { petId: 7 },
      full
    );
    const confirmToken =
      JSON.parse(text(preview)).confirmToken ?? JSON.parse(text(preview)).token;
    expect(confirmToken, text(preview)).toBeTruthy();
    const refused = await call(
      "service_confirm",
      { token: confirmToken },
      write
    );
    expect(refused.result?.isError).toBe(true);
    expect(text(refused)).toContain("mcp:irreversible");
    expect(requests).toEqual([]);
    const allowed = await call(
      "service_confirm",
      { token: confirmToken },
      full
    );
    expect(allowed.result?.isError).toBeUndefined();
    expect(requests).toEqual(["DELETE /pet/7"]);
  });

  it("lets a service-targeted token confirm the operation it previewed", async () => {
    const targeted = "t".repeat(64);
    const configDir = await mkdtemp(
      join(tmpdir(), "thebe-mcp-target-confirm-")
    );
    createDeviceToken({
      configDir,
      name: "Petstore writer",
      scope: "mcp:service:petstore:irreversible",
      generate: () => targeted,
    });
    const requests: string[] = [];
    const { call } = setup(
      true,
      requests,
      [],
      createTokenVerifier({ configDir, env: {} })
    );

    const preview = await call(
      "service__petstore__deletePet",
      { petId: 7 },
      targeted
    );
    expect(preview.result?.isError).toBeUndefined();
    const confirmToken =
      JSON.parse(text(preview)).confirmToken ?? JSON.parse(text(preview)).token;
    expect(confirmToken).toBeTruthy();

    const confirmed = await call(
      "service_confirm",
      { token: confirmToken },
      targeted
    );
    expect(confirmed.result?.isError).toBeUndefined();
    expect(requests).toEqual(["DELETE /pet/7"]);
  });

  it("does not lend an irreversible grant from another service to a confirm token", async () => {
    const full = "f".repeat(64);
    const crossScoped = "c".repeat(64);
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-cross-confirm-"));
    createDeviceToken({
      configDir,
      name: "Full previewer",
      generate: () => full,
    });
    createDeviceToken({
      configDir,
      name: "Cross scoped",
      scopes: ["mcp:service:petstore:write", "mcp:service:other:irreversible"],
      generate: () => crossScoped,
    });
    const requests: string[] = [];
    const { call } = setup(
      true,
      requests,
      [],
      createTokenVerifier({ configDir, env: {} })
    );

    const preview = await call(
      "service__petstore__deletePet",
      { petId: 7 },
      full
    );
    const confirmToken =
      JSON.parse(text(preview)).confirmToken ?? JSON.parse(text(preview)).token;
    const refused = await call(
      "service_confirm",
      { token: confirmToken },
      crossScoped
    );

    expect(refused.result?.isError).toBe(true);
    expect(text(refused)).toContain("mcp:irreversible");
    expect(requests).toEqual([]);
  });
});

describe("/mcp operator marks on provider tools", () => {
  function marked() {
    const calls: string[] = [];
    const tool = (name: string, extra: Record<string, unknown>) => ({
      id: `mcp:box/${name}`,
      name: `mcp:box/${name}`,
      description: name,
      inputSchema: { type: "object" },
      category: "other" as const,
      permission: "confirm" as const,
      source: "external" as const,
      serverName: "box",
      ...extra,
    });
    const registry: McpRegistry = {
      async listTools() {
        return [
          // The server calls it destructive; the operator says it can be undone.
          tool("wipe_cache", {
            annotations: { destructiveHint: true },
            irreversible: false,
          }),
          // The server says nothing; the operator says it cannot be undone.
          tool("purge_library", { irreversible: true }),
        ];
      },
      async listServers() {
        return [];
      },
      async setServerEnabled(name, enabled) {
        return { name, status: enabled ? "configured" : "disabled" };
      },
      async invokeTool(name) {
        calls.push(name);
        return "done";
      },
      close() {},
    };
    return { registry, calls };
  }

  it("beat the server's hint in both directions, for a token that may only write", async () => {
    const write = "w".repeat(64);
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-marks-"));
    createDeviceToken({
      configDir,
      name: "Writer",
      scope: "mcp:write",
      generate: () => write,
    });
    const { registry, calls } = marked();
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: containers(),
      mcp: registry,
      mcpWritesAllowed: true,
    });
    const handler = createThebeHttpHandler({
      version: "0.1.0",
      agent,
      token: createTokenVerifier({ configDir, env: {} }),
    });
    const run = async (name: string) => {
      const res = await handler.handle(
        new Request("http://127.0.0.1:8787/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${write}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: {} },
          }),
        })
      );
      return (await res.json()) as {
        result?: { isError?: boolean; content?: Array<{ text: string }> };
      };
    };
    expect((await run("mcp:box/wipe_cache")).result?.isError).toBeUndefined();
    const refused = await run("mcp:box/purge_library");
    expect(refused.result?.isError).toBe(true);
    expect(refused.result?.content?.[0]?.text).toContain("mcp:irreversible");
    expect(calls).toEqual(["mcp:box/wipe_cache"]);
  });
});

describe("/mcp operator marks on service API operations", () => {
  it("replace the HTTP-method rule: a DELETE marked reversible runs, a POST marked irreversible is held", async () => {
    const write = "w".repeat(64);
    const configDir = await mkdtemp(join(tmpdir(), "thebe-mcp-opmarks-"));
    createDeviceToken({
      configDir,
      name: "Writer",
      scope: "mcp:write",
      generate: () => write,
    });
    const requests: string[] = [];
    const op = (id: string, method: string, irreversible: boolean) => ({
      id,
      method,
      path: `/${id}`,
      readOnly: false,
      writable: true,
      irreversible,
      parameters: [],
    });
    const provider: ServiceAPIProvider = {
      id: "shop",
      catalog: () => ({ operations: [] }),
      request: async (input) => {
        requests.push(`${input.method} ${input.path}`);
        return { ok: true, status: 200, body: {} };
      },
      operations: async () => [
        op("removeNote", "DELETE", false),
        op("emptyTrash", "POST", true),
      ],
    };
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: containers(),
      serviceAPIProviders: [provider],
      mcpWritesAllowed: true,
    });
    const handler = createThebeHttpHandler({
      version: "0.1.0",
      agent,
      token: createTokenVerifier({ configDir, env: {} }),
    });
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await handler.handle(
        new Request("http://127.0.0.1:8787/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${write}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        })
      );
      return (await res.json()) as {
        result?: { isError?: boolean; content?: Array<{ text: string }> };
      };
    };
    const reversible = await call("service__shop__removeNote");
    expect(reversible.result?.isError).toBeUndefined();
    const held = await call("service__shop__emptyTrash");
    expect(held.result?.isError).toBe(true);
    expect(held.result?.content?.[0]?.text).toContain("mcp:irreversible");
    // The held one never reached a preview, so there is nothing to confirm.
    expect(requests).toEqual([]);
  });

  it("refuses POST /v1/mcp-approvals/:id/resolve with 503 during quiesce without marking the approval failed, and aligns confirm TTL with MCP approval TTL", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-quiesce-"));
    try {
      const provider: ServiceAPIProvider = {
        id: "shop",
        catalog: () => ({ operations: [] }),
        request: async () => ({ ok: true, status: 200, body: { saved: true } }),
        operations: async () => [
          {
            id: "removeNote",
            method: "DELETE",
            path: "/removeNote",
            readOnly: false,
            writable: true,
            irreversible: false,
            parameters: [],
          },
        ],
      };
      const agent = createThebeAgent({
        runtime: createFakeRuntime().runtime,
        provider: containers(),
        serviceAPIProviders: [provider],
        mcpWritesAllowed: true,
        mcpWritesApproval: true,
        agentStoreDir: dir,
      });
      const handler = createThebeHttpHandler({ version: "0.1.0", agent });
      const mcpCall = async (
        name: string,
        args: Record<string, unknown> = {}
      ) => {
        const res = await handler.handle(
          new Request("http://127.0.0.1:8787/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name, arguments: args },
            }),
          })
        );
        return (await res.json()) as {
          result?: { content?: Array<{ text: string }> };
        };
      };

      const preview = await mcpCall("service__shop__removeNote");
      const previewBody = JSON.parse(preview.result!.content![0]!.text) as {
        confirmToken: string;
        expiresInSeconds: number;
      };
      expect(previewBody.expiresInSeconds).toBe(600);

      const held = await mcpCall("container_restart", { id: "emby" });
      const approvalId = (
        JSON.parse(held.result!.content![0]!.text) as { approvalId: string }
      ).approvalId;

      await agent.quiesce();

      const httpResolve = await handler.handle(
        new Request(
          `http://127.0.0.1:8787/v1/mcp-approvals/${approvalId}/resolve`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ response: "allow" }),
          }
        )
      );
      expect(httpResolve.status).toBe(503);
      expect(agent.getMcpApproval(approvalId)?.status).toBe("pending");

      await expect(
        agent.resolveMcpApproval(approvalId, "allow", "owner")
      ).rejects.toMatchObject({ status: 503 });
      expect(agent.getMcpApproval(approvalId)?.status).toBe("pending");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
