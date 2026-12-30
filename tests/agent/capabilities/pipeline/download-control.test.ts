import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import type {
  DownloadItem,
  DownloadProvider,
} from "../../../../src/agent/capabilities/pipeline/interface.ts";
import { createThebeAgent } from "../../../../src/agent/index.ts";
import { createDownloadHub } from "../../../../src/plugins/storage/pipeline/download-hub.ts";
import { downloadItem } from "../../../support/download-item.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";

const containerProvider = (): ContainerInfoProvider => ({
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
});

function recordingRuntime() {
  const fake = createFakeRuntime();
  const creates: Array<Parameters<typeof fake.runtime.createSession>[0]> = [];
  const runtime = {
    ...fake.runtime,
    async createSession(
      create: Parameters<typeof fake.runtime.createSession>[0]
    ) {
      creates.push(create);
      return fake.runtime.createSession(create);
    },
  };
  return { runtime, creates };
}

const downloads = (extra: Partial<DownloadProvider>): DownloadProvider => ({
  service: "qbittorrent",
  add: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  ...extra,
});

function torrent(index: number): DownloadItem {
  const id = index.toString(16).padStart(40, "a");
  return {
    id,
    hash: id,
    engine: "qbittorrent",
    name: "Same title",
    state: "downloading",
    phase: "downloading",
    progress: index / 100,
    badges: ["no_progress"],
    capabilities: ["pause", "remove", "remove_with_files"],
  };
}

function conversations(
  provider: DownloadProvider,
  options: { now?: () => Date; auditPath?: string } = {}
) {
  const fake = createFakeRuntime();
  const agent = createThebeAgent({
    runtime: fake.runtime,
    provider: containerProvider(),
    pipeline: { downloads: provider },
    ...options,
  });
  async function call(name: string, args: unknown, thebeSessionId?: string) {
    fake.queueTurns([{ kind: "tools", calls: [{ name, args }] }]);
    await agent.prompt("Check the queue", { thebeSessionId });
    const result = fake.inboundToolResults().at(-1)!;
    expect(result.toolName).toBe(name);
    return {
      ...result,
      value: JSON.parse(result.text.split("\n").slice(1, -1).join("\n")),
    };
  }
  return { agent, call, fake };
}

describe("download references in a conversation", () => {
  it("scopes an App target to the receiving session and rechecks the status capability after lookup", async () => {
    const task = torrent(12);
    const binding = { instanceId: "ins_a", connectionRevision: "rev_a" };
    let capabilities = ["download_status"];
    const get = vi.fn(async () => task);
    const { agent, call, fake } = conversations(
      downloads({
        get,
        connection: () => ({ ...binding, capabilities }),
      })
    );
    fake.queueTurns([{ kind: "text", text: "No progress" }]);
    const context = {
      download: { ...binding, engine: task.engine, nativeId: task.id },
    };
    const { thebeSessionId } = await agent.prompt("What happened?", {
      context,
    });
    const prompt = (await agent.loadMessages(thebeSessionId)).find(
      (row) => row.role === "user"
    )?.text;
    const ref = prompt?.match(/dl_[a-f0-9]{32}/)?.[0];
    expect(ref).toBeDefined();
    const another = await agent.createSession();
    expect(
      (await call("download_status", { ref }, another.thebeSessionId)).isError
    ).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    expect(
      (await call("download_status", { ref }, thebeSessionId)).value
    ).toMatchObject({ ref, phase: "downloading" });
    get.mockImplementationOnce(async () => {
      capabilities = [];
      return task;
    });
    fake.queueTurns([{ kind: "text", text: "Unexpected" }]);
    await expect(
      agent.prompt("Again", { context, thebeSessionId })
    ).rejects.toMatchObject({ code: "download_unconfirmed" });
  });

  it("closes the sessionless invocation path to native download IDs", async () => {
    const gid = "0123456789abcdef";
    const provider = downloads({
      service: "aria2",
      list: async () => [
        downloadItem({
          engine: "aria2",
          hash: gid,
          name: gid,
          state: "paused",
          progress: 0.3,
        }),
      ],
      pause: vi.fn(),
      resume: vi.fn(),
      remove: vi.fn(),
    });
    const { agent } = conversations(provider);
    for (const name of [
      "download_list",
      "download_status",
      "download_add",
      "download_pause",
      "download_resume",
      "download_delete",
    ]) {
      await expect(
        agent.invokeTool(name, { hash: gid, hashes: [gid] })
      ).rejects.toMatchObject({
        status: 403,
        message: expect.not.stringContaining(gid),
      });
    }
    expect(agent.pendingPermissionIds()).toEqual([]);
  });

  it("advertises the reference input and never interprets the former hash field as a native id", async () => {
    const item = torrent(14);
    const { runtime, creates } = recordingRuntime();
    const agent = createThebeAgent({
      runtime,
      provider: containerProvider(),
      pipeline: {
        downloads: downloads({
          list: async () => [item],
          get: async (id) => (id === item.id ? item : undefined),
        }),
      },
    });
    await agent.createSession();
    const tools = creates[0]!.customTools;
    const status = tools.find((tool) => tool.name === "download_status")!;
    expect(status.parameters).toMatchObject({
      properties: { ref: { type: "string" } },
      required: ["ref"],
    });
    const result = await tools
      .find((tool) => tool.name === "download_list")!
      .execute("list", {});
    const { ref } = JSON.parse(result.content[0]!.text.split("\n")[1]!)
      .downloads[0];
    expect(
      (await status.execute("status", { hash: ref })).content[0]!.text
    ).toContain(ref);
    expect(
      (await status.execute("status", { hash: item.hash, ref })).isError
    ).toBe(true);
  });

  it("round trips 40 same-name torrents through the model using only opaque references", async () => {
    const items = Array.from({ length: 40 }, (_, index) => torrent(index));
    const { call } = conversations(
      downloads({
        list: async ({ limit }) => items.slice(0, limit),
        get: async (id) => items.find((item) => item.id === id),
      })
    );
    const listed = await call("download_list", { limit: 40 });
    const refs = listed.value.downloads.map((row: { ref: string }) => row.ref);
    expect(new Set(refs).size).toBe(40);
    for (const [index, { id, hash: _hash, ...item }] of items.entries()) {
      const ref = refs[index];
      expect(listed.text).not.toContain(id);
      expect(listed.value.downloads[index]).toEqual({ ...item, ref });
      const status = await call("download_status", { ref });
      expect(status.isError).toBe(false);
      expect(status.value).toEqual({ ...item, ref });
    }
  });

  it("keeps embedded torrent ids out of pages, provider errors, events and history", async () => {
    const first = torrent(1);
    const second = torrent(2);
    const items = [first, second];
    const repeated = `task_${first.id}_${second.id.toUpperCase()}_copy`;
    for (const item of items)
      Object.assign(item, {
        name: repeated,
        category: repeated,
        message: `Failed ${repeated}`,
        savePath: `/${repeated}`,
        contentPath: `/${repeated}/file`,
      });
    const provider = downloads({
      get: async (id) => items.find((item) => item.id === id),
      listWithProblems: async () => ({
        downloads: items,
        unreachable: [`aria2: timeout_${second.id}`],
      }),
    });
    const { agent, call, fake } = conversations(provider);
    const full = await call("download_list", { limit: 2 });
    const page = await call("download_list", { view: "full", offset: 1 });
    const { ref } = page.value.downloads[0];
    const detail = await call("download_status", { ref });
    expect(detail.value).toMatchObject({
      ref,
      name: expect.stringContaining(ref),
      message: expect.stringContaining("Failed"),
      contentPath: expect.stringContaining("/file"),
    });
    provider.listWithProblems = async () => {
      throw new Error(`qbittorrent: offline_${first.id}`);
    };
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "download_list", args: { view: "full" } }],
      },
    ]);
    await agent.prompt("Check the queue");
    expect(fake.inboundToolResults().at(-1)?.isError).toBe(true);
    const visible = JSON.stringify([
      full,
      page,
      detail,
      fake.inboundToolResults(),
      agent.events(),
      await agent.loadMessages(agent.lastThebeSessionId()!),
    ]).toLowerCase();
    for (const item of items) expect(visible).not.toContain(item.id);
  });

  it("rejects foreign, forged, expired and native references before lookup without echoing them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-download-"));
    try {
      const item = torrent(27);
      let time = Date.now();
      const reads: string[] = [];
      const { agent, call } = conversations(
        downloads({
          list: async () => [item],
          get: async (id) => {
            reads.push(id);
            return item;
          },
        }),
        { now: () => new Date(time), auditPath: join(dir, "audit.jsonl") }
      );
      const listed = await call("download_list", {});
      const { ref } = listed.value.downloads[0];
      const owner = agent.lastThebeSessionId()!;
      const other = await agent.createSession();
      const rejected = {
        isError: true,
        value: {
          code: "download_ref_invalid",
          message: expect.stringContaining("download_list"),
        },
      };
      expect(
        await call("download_status", { ref }, other.thebeSessionId)
      ).toMatchObject(rejected);
      const credential = "private,gateway credential!";
      for (const input of [
        { ref: item.hash },
        { hash: item.hash },
        { ref: credential },
        { hash: credential },
        { ref: ref + "x" },
      ]) {
        const result = await call("download_status", input, owner);
        expect(result).toMatchObject(rejected);
        expect(result.text).not.toContain(credential);
      }
      time += 5 * 60_000;
      expect(await call("download_status", { ref }, owner)).toMatchObject(
        rejected
      );
      expect(reads).toEqual([]);
      const audit = await agent.listAudit({ method: "download_status" });
      expect(audit.entries).toHaveLength(7);
      expect(JSON.stringify(audit)).not.toContain(credential);
      const next = (await call("download_list", {}, owner)).value.downloads[0];
      expect(
        (await call("download_status", { ref: next.ref }, owner)).value
      ).toEqual(next);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("routes each reference to its own engine, keeping partial results and rejecting changed targets", async () => {
    const torrentItem = torrent(1);
    const gid = "0123456789abcdef";
    const direct = downloadItem({
      engine: "aria2",
      hash: gid,
      name: gid,
      message: `Stopped ${gid}`,
      state: "paused",
      progress: 0.6,
      capabilities: ["remove", "remove_with_files", "resume"],
    });
    let online = true;
    let unavailable = false;
    let current: DownloadItem | undefined = direct;
    const hub = createDownloadHub([
      downloads({
        list: async () => {
          if (!online) throw new Error("offline");
          return [torrentItem];
        },
        get: async (id) => (id === torrentItem.id ? torrentItem : undefined),
      }),
      downloads({
        service: "aria2",
        list: async () => [direct],
        get: async (id) => {
          if (unavailable) throw new Error(`Timeout while reading ${id}`);
          return id === gid ? current : undefined;
        },
      }),
    ])!;
    const { call } = conversations(hub);
    const listed = await call("download_list", { view: "full" });
    expect(listed.text).not.toContain(gid);
    const [qb, aria] = listed.value.downloads;
    expect(aria.message).toBe(`Stopped ${aria.ref}`);
    expect((await call("download_status", { ref: qb.ref })).value).toEqual(qb);
    current = {
      ...direct,
      progress: 1,
      state: "completed",
      phase: "completed",
      capabilities: ["remove"],
    };
    const status = await call("download_status", { ref: aria.ref });
    expect(status.text).not.toContain(gid);
    expect(status.value).toMatchObject({
      engine: "aria2",
      ref: aria.ref,
      state: "completed",
      phase: "completed",
      badges: [],
      progress: 1,
      capabilities: ["remove"],
    });
    online = false;
    expect((await call("download_list", { view: "full" })).value).toMatchObject(
      {
        downloads: [{ engine: "aria2" }],
        unreachable: ["qbittorrent: offline"],
      }
    );
    unavailable = true;
    const offline = await call("download_status", { ref: aria.ref });
    expect(offline).toMatchObject({
      isError: true,
      value: { code: "download_unavailable" },
    });
    expect(offline.text).not.toContain(gid);
    unavailable = false;
    for (current of [
      { ...direct, engine: "qbittorrent" as const },
      { ...direct, id: "1111111111111111", hash: "1111111111111111" },
      undefined,
    ]) {
      expect(await call("download_status", { ref: aria.ref })).toMatchObject({
        isError: true,
        value: { code: "download_ref_invalid" },
      });
    }
  });

  it("rejects an instance or revision change before lookup and during an in-flight read", async () => {
    const item = torrent(9);
    const original = { instanceId: "nas-a", connectionRevision: "v1" };
    let binding: typeof original | undefined = original;
    let drift = false;
    let reads = 0;
    const provider = {
      ...downloads({
        list: async () => {
          if (drift) binding = undefined;
          return [item];
        },
        get: async () => {
          ++reads;
          if (drift) binding = undefined;
          return item;
        },
      }),
      connection: () => binding,
    };
    const { call } = conversations(provider);
    const rejected = {
      isError: true,
      value: { message: expect.stringContaining("download_list") },
    };
    for (const changed of [
      { ...original, instanceId: "nas-b" },
      { ...original, connectionRevision: "v2" },
      undefined,
    ]) {
      binding = original;
      const { ref } = (await call("download_list", {})).value.downloads[0];
      binding = changed;
      expect(await call("download_status", { ref })).toMatchObject(rejected);
      binding = original;
      expect(await call("download_status", { ref })).toMatchObject(rejected);
    }
    expect(reads).toBe(0);
    const { ref } = (await call("download_list", {})).value.downloads[0];
    drift = true;
    expect(await call("download_status", { ref })).toMatchObject(rejected);
    binding = original;
    expect(await call("download_list", {})).toMatchObject(rejected);
  });
});

describe("aria2 removal in a session", () => {
  it("requires irreversible consent when removing a live task can run the owner's cleanup script", async () => {
    const { runtime, creates } = recordingRuntime();
    const item = downloadItem({
      engine: "aria2",
      hash: "a123456789abcdef",
      name: "Backup",
      state: "paused",
      progress: 0.1,
      capabilities: ["remove", "remove_with_files", "resume"],
    });
    const remove = vi.fn();
    const agent = createThebeAgent({
      runtime,
      provider: containerProvider(),
      pipeline: {
        downloads: downloads({
          service: "aria2",
          list: async () => [item],
          get: async () => item,
          remove,
        }),
      },
    });
    await agent.createSession();
    const { customTools, permissionHandler } = creates[0]!;
    const listed = await customTools
      .find((t) => t.name === "download_list")!
      .execute("list", { view: "full" });
    const ref = listed.content[0]!.text.match(/dl_[a-f0-9]{32}/)?.[0];
    const check = (deleteFiles: boolean) =>
      permissionHandler!.preflight!({
        permissionId: "check",
        toolCallId: "remove",
        toolName: "download_delete",
        args: { ref, deleteFiles },
      });
    expect(await check(false)).toBe("deny");
    expect(await check(true)).toBe("ask");
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("download pause and resume in a session", () => {
  it("checks an exact one-shot approval across concurrent resume replays, including a stalled write", async () => {
    const { runtime, creates } = recordingRuntime();
    const items = [torrent(7), torrent(8)].map((item): DownloadItem => ({
      ...item,
      phase: "completed",
      state: "completed",
      badges: [],
      capabilities: ["resume", "remove"],
    }));
    const writes: string[][] = [];
    const agent = createThebeAgent({
      runtime,
      provider: containerProvider(),
      toolWatchdogMs: 100,
      pipeline: {
        downloads: downloads({
          list: async () => items,
          get: async (id) => items.find((item) => item.id === id),
          resume: async (ids) => {
            writes.push(ids);
            if (ids.length === 1) await new Promise(() => {});
            for (const item of items) {
              item.badges = ["seeding"];
              item.state = "seeding";
              item.capabilities = ["pause", "remove"];
            }
          },
        }),
      },
    });
    const { thebeSessionId } = await agent.createSession();
    const { customTools, permissionHandler } = creates[0]!;
    const tool = (name: string) =>
      customTools.find((item) => item.name === name)!;
    const list = await tool("download_list").execute("list", { view: "full" });
    const refs: string[] = JSON.parse(
      list.content[0]!.text.split("\n")[1]!
    ).downloads.map((item: { ref: string }) => item.ref);
    const resume = tool("download_resume");
    const approve = async (toolCallId: string, args: unknown) => {
      const request = {
        toolName: "download_resume",
        toolCallId,
        permissionId: "p-" + toolCallId,
        args,
      };
      expect(await permissionHandler!.preflight!(request)).toBe("ask");
      const waiting = permissionHandler!.request(request);
      await vi.waitFor(() =>
        expect(agent.pendingPermissionIds()).toContain(request.permissionId)
      );
      await agent.resolvePermission(thebeSessionId, request.permissionId, {
        response: "allow",
      });
      expect(await waiting).toBe("allow");
    };
    const single = { ref: refs[0] };
    expect((await resume.execute("unapproved", single)).isError).toBe(true);
    await approve("tampered", single);
    expect((await resume.execute("tampered", { ref: refs[1] })).isError).toBe(
      true
    );
    expect(writes).toEqual([]);
    await approve("stalled", single);
    const timeout = await resume.execute("stalled", single);
    expect(timeout.isError).toBe(true);
    expect(timeout.content[0]!.text).toContain('"status":"unknown"');
    expect((await resume.execute("retry", single)).content[0]!.text).toContain(
      '"status":"unknown"'
    );
    await Promise.all([approve("a", { refs }), approve("b", { refs })]);
    const results = await Promise.all([
      resume.execute("a", { refs }),
      resume.execute("b", { refs }),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]!.content[0]!.text).toContain('"verified":true');
    expect(writes).toEqual([[items[0]!.id], items.map((item) => item.id)]);
    expect(resume.parameters).toMatchObject({
      properties: {
        ref: { type: "string" },
        refs: { type: "array" },
        idempotencyKey: { type: "string" },
      },
    });
  });
  it("registers both tools and gates them behind approval", async () => {
    const { runtime, creates } = recordingRuntime();
    const agent = createThebeAgent({
      runtime,
      provider: containerProvider(),
      pipeline: {
        downloads: downloads({
          pause: async () => {},
          resume: async () => {},
          remove: async () => {},
        }),
      },
    });

    await agent.createSession();
    const create = creates[0]!;
    expect(create.customTools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "download_list",
        "download_status",
        "download_pause",
        "download_resume",
        "download_delete",
      ])
    );
    expect(create.toolsRequiringApproval).toEqual(
      expect.arrayContaining([
        "download_pause",
        "download_resume",
        "download_delete",
      ])
    );
    expect(create.toolsRequiringApproval).not.toContain("download_list");
  });

  it("offers neither tool when the downloader cannot pause or resume", async () => {
    const { runtime, creates } = recordingRuntime();
    const agent = createThebeAgent({
      runtime,
      provider: containerProvider(),
      pipeline: { downloads: downloads({}) },
    });

    await agent.createSession();
    const create = creates[0]!;
    const names = create.customTools.map((tool) => tool.name);
    expect(names).toContain("download_add");
    expect(names).not.toContain("download_pause");
    expect(names).not.toContain("download_resume");
    expect(names).not.toContain("download_delete");
    expect(create.toolsRequiringApproval).not.toContain("download_pause");
  });
});
