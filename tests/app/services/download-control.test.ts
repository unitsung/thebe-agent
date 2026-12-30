import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DownloadItem,
  DownloadProvider,
} from "../../../src/agent/capabilities/pipeline/interface.ts";
import { createThebeAgent } from "../../../src/agent/index.ts";
import { createThebeHttpHandler } from "../../../src/delivery/http/handler.ts";
import { createDownloadHub } from "../../../src/plugins/storage/pipeline/download-hub.ts";
import { QBittorrentDownloadProvider } from "../../../src/plugins/storage/qbittorrent/downloads.ts";
import { Aria2DownloadProvider } from "../../../src/plugins/storage/pipeline/aria2-downloads.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import { startIsolatedDownloads } from "../../support/qbittorrent.ts";

function torrent(index: number): DownloadItem {
  const id = index.toString(16).padStart(40, "b");
  return {
    id,
    hash: id,
    engine: "qbittorrent",
    name: "Same title",
    state: "downloading",
    phase: "downloading",
    progress: 0.25,
    badges: [],
    capabilities: ["pause", "remove", "remove_with_files"],
  };
}

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function conversation(
  engines?: DownloadProvider[],
  toolWatchdogMs?: number
) {
  const dir = await mkdtemp(join(tmpdir(), "thebe-control-"));
  dirs.push(dir);
  const fake = createFakeRuntime();
  const items = [torrent(1), torrent(2)];
  const writes: unknown[] = [];
  const clock = { time: Date.now() };
  const connection = {
    instanceId: "nas-a",
    connectionRevision: "1",
    capabilities: [
      "download_status",
      "download_pause",
      "download_resume",
      "download_delete",
    ],
  };
  const provider: DownloadProvider = {
    connection: () => connection,
    service: "qbittorrent+aria2",
    add: vi.fn(),
    list: async () => items,
    get: async (id) => items.find((item) => item.id === id),
    remove: async (ids, files) => {
      writes.push(["delete", ids, files]);
      for (const id of ids)
        items.splice(
          items.findIndex((item) => item.id === id),
          1
        );
    },
    pause: async (ids) => {
      writes.push(["pause", ids]);
      for (const item of items.filter((item) => ids.includes(item.id))) {
        item.phase = item.state = "paused";
        item.capabilities = ["resume", "remove", "remove_with_files"];
      }
    },
  };
  if (engines) Object.assign(provider, createDownloadHub(engines));
  const agent = createThebeAgent({
    runtime: fake.runtime,
    toolWatchdogMs,
    provider: {
      listContainers: async () => [],
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    },
    pipeline: { downloads: provider },
    auditPath: join(dir, "audit.jsonl"),
    agentStoreDir: dir,
    now: () => new Date(clock.time),
  });
  const handler = createThebeHttpHandler({ agent, version: "test" });
  async function http(path: string, body?: unknown) {
    const response = await handler.handle(
      new Request(
        "http://localhost/v1/" + path,
        body
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}
      )
    );
    expect(response.status).toBe(200);
    return (await response.json()) as {
      permissions: { id: string; input: unknown }[];
      entries: unknown[];
      content: string;
    };
  }
  async function call(name: string, args: unknown, thebeSessionId?: string) {
    fake.queueTurns([{ kind: "tools", calls: [{ name, args }] }]);
    const result = await agent.prompt("Control this download", {
      thebeSessionId,
    });
    const end = result.events.findLast((event) => event.type === "tool_end");
    if (!end || end.type !== "tool_end") throw new Error("Missing tool result");
    const text = end.text ?? "";
    const json = text.startsWith("<")
      ? text.split("\n").slice(1, -1).join("\n")
      : text;
    return {
      isError: end.isError,
      text,
      value: json.startsWith("{") ? JSON.parse(json) : undefined,
    };
  }
  async function permission() {
    await vi.waitFor(() =>
      expect(agent.pendingPermissionIds()).toHaveLength(1)
    );
    return (await http("permissions")).permissions[0]!;
  }
  const resolve = (id: string, response: "allow" | "deny") =>
    http(`permissions/${id}/resolve`, { response });
  const rows = (await call("download_list", { view: "full" })).value.downloads;
  return {
    call,
    permission,
    resolve,
    rows,
    writes,
    items,
    provider,
    http,
    agent,
    fake,
    clock,
    connection,
  };
}

describe("download controls in a Core conversation", () => {
  const binary = process.env.THEBE_TEST_QBITTORRENT_NOX;
  if (binary)
    it("isolates same-name downloads on a live qBittorrent engine", async () => {
      const dir = await mkdtemp(join(tmpdir(), "thebe-qbt-"));
      dirs.push(dir);
      await startIsolatedDownloads(
        binary,
        dir,
        async ({ provider, active, paused, writes, setActive, stop }) => {
          const {
            agent,
            fake,
            call,
            permission,
            resolve,
            connection,
            clock,
            http,
          } = await conversation([provider]);
          const owner = agent.lastThebeSessionId()!;
          const first = (
            await call("download_list", { view: "full", limit: 1 }, owner)
          ).value;
          const next = (
            await call(
              "download_list",
              { view: "full", limit: 1, offset: first.page.nextOffset },
              owner
            )
          ).value;
          const { ref } = first.downloads[0];
          const other = next.downloads[0].ref;
          expect(other).not.toBe(ref);
          expect(first.downloads[0].phase).toBe("downloading");
          expect(next.downloads[0].phase).toBe("paused");
          expect(
            (await call("download_status", { ref: other }, owner)).value
          ).toMatchObject({
            ref: other,
            phase: "paused",
            category: expect.stringContaining(other),
            savePath: expect.stringContaining(other),
          });
          const { instanceId, connectionRevision } = connection;
          fake.queueTurns([{ kind: "text", text: "Checked" }]);
          await agent.prompt("Check this task", {
            thebeSessionId: owner,
            context: {
              download: {
                instanceId,
                connectionRevision,
                nativeId: active,
                engine: "qbittorrent",
              },
            },
          });
          const sibling = (await agent.createSession()).thebeSessionId;
          const invalid = {
            isError: true,
            value: {
              code: "download_ref_invalid",
              message: expect.stringContaining("download_list"),
            },
          };
          expect(await call("download_pause", { ref }, sibling)).toMatchObject(
            invalid
          );
          const pause = () => call("download_pause", { ref }, owner);
          const denied = pause();
          const prompt = await permission();
          expect(writes).toEqual([]);
          await resolve(prompt.id, "deny");
          expect((await denied).isError).toBe(true);
          const changed = pause();
          const stale = await permission();
          await setActive(false);
          await resolve(stale.id, "allow");
          expect(await changed).toMatchObject({
            value: { code: "download_unsupported" },
          });
          expect(writes).toEqual([]);
          await setActive(true);
          const pending = pause();
          const preview = await permission();
          expect(preview.input).toMatchObject({
            action: "pause",
            targets: [
              { ref, phase: "downloading", name: expect.stringContaining(ref) },
            ],
          });
          expect(writes).toEqual([]);
          await resolve(preview.id, "allow");
          const result = await pending;
          // qBittorrent can still report the previous phase on the immediate readback.
          const confirmed = result.value.targets[0].phase === "paused";
          expect(result.value).toMatchObject({
            status: confirmed ? "verified" : "unverified",
            verified: confirmed,
            targets: [{ ref }],
          });
          expect((await pause()).value).toEqual(result.value);
          await vi.waitFor(
            async () =>
              expect((await provider.get(active))?.phase).toBe("paused"),
            { timeout: 5000 }
          );
          expect(
            (await call("download_status", { ref }, owner)).value.phase
          ).toBe("paused");
          expect((await provider.get(paused))?.phase).toBe("paused");
          const receipt = await http(
            `artifacts/${result.value.artifactId}/content`
          );
          expect(JSON.parse(receipt.content)).toMatchObject({
            action: "pause",
            verified: confirmed,
          });
          connection.connectionRevision = "2";
          expect(await call("download_resume", { ref }, owner)).toMatchObject(
            invalid
          );
          const fresh = (await call("download_list", { view: "full" }, owner))
            .value.downloads;
          clock.time += 300_001;
          expect(
            await call("download_resume", { ref: fresh[0].ref }, owner)
          ).toMatchObject(invalid);
          const latest = (await call("download_list", { view: "full" }, owner))
            .value.downloads;
          await stop();
          expect(
            await call("download_resume", { ref: latest[0].ref }, owner)
          ).toMatchObject({
            value: { code: "download_unavailable" },
          });
          expect(writes).toEqual([`/api/v2/torrents/stop?hashes=${active}`]);
          const history = await agent.loadMessages(owner);
          expect(JSON.stringify(history)).toContain("Selected download");
          const visible = JSON.stringify([
            history,
            fake.inboundToolResults(),
            agent.events(),
            preview,
            prompt,
            receipt,
            await agent.listAudit({ method: "download_pause" }),
          ]).toLowerCase();
          for (const id of [active, paused]) expect(visible).not.toContain(id);
        }
      );
    }, 30_000);

  it("stops serial writes after the watchdog interrupts the first aria2 removal", async () => {
    const tasks = ["a", "b"].map((id) => ({
      gid: id.repeat(16),
      status: "active",
    }));
    const writes: string[] = [];
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const aria = new Aria2DownloadProvider({
      baseUrl: "https://aria.example",
      fetch: async (_, init) => {
        const { method, params } = JSON.parse(String(init?.body));
        if (method === "aria2.tellStatus")
          return Response.json({
            result: tasks.find((task) => task.gid === params[0]),
          });
        if (method.startsWith("aria2.tell"))
          return Response.json({
            result: method === "aria2.tellActive" ? tasks : [],
          });
        writes.push(method);
        await delayed;
        return Response.json({ result: "OK" });
      },
    });
    const { call, rows, permission, resolve } = await conversation([aria], 150);
    const args = {
      refs: rows.map((row: { ref: string }) => row.ref),
      deleteFiles: true,
      idempotencyKey: "interrupted-removal",
    };
    const pending = call("download_delete", args);
    await resolve((await permission()).id, "allow");
    expect((await pending).text).toContain('"status":"unknown"');
    release();
    // The watchdog returns before the interrupted operation finishes saving its receipt.
    expect((await call("download_delete", args)).value).toMatchObject({
      status: "unknown",
      verified: false,
      artifactId: expect.any(String),
    });
    expect(writes).toEqual(["aria2.forceRemove"]);
  });
  it.each([
    "401",
    "403",
    "expiry",
    "revision",
    "malformed",
    "missing",
    "drift",
  ])("guards qBittorrent dispatch and readback on %s", async (scenario) => {
    const hash = torrent(1).hash;
    const writes: string[] = [];
    let reads = 0;
    const qb = new QBittorrentDownloadProvider({
      baseUrl: "https://qb.example",
      username: "u",
      password: "p",
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith("auth/login"))
          return new Response("Ok.", {
            headers: { "set-cookie": "SID=test;" },
          });
        if (url.endsWith("app/version")) return new Response("v5");
        if (url.includes("torrents/info")) {
          if (url.includes("hashes=") && ++reads === 3) {
            if (scenario === "expiry") clock.time += 300_000;
            if (scenario === "revision") connection.connectionRevision = "2";
            if (scenario === "drift")
              return Response.json([{ hash, state: "unknown" }]);
          }
          const state = !writes.length
            ? "pausedDL"
            : scenario === "missing"
              ? undefined
              : "unknown";
          return Response.json([{ hash, state }]);
        }
        writes.push(url);
        return new Response("", { status: Number(scenario) || 200 });
      },
    });
    const { call, rows, permission, resolve, clock, connection } =
      await conversation([qb]);
    const pending = call("download_resume", { ref: rows[0].ref });
    await resolve((await permission()).id, "allow");
    expect(await pending).toMatchObject({ isError: true });
    expect(writes).toHaveLength(
      ["expiry", "revision", "drift"].includes(scenario) ? 0 : 1
    );
  });
  it("never stops a finished aria2 task that became active during queue-only removal", async () => {
    const gid = "0123456789abcdef";
    const writes: string[] = [];
    let reads = 0;
    const aria = new Aria2DownloadProvider({
      baseUrl: "https://aria.example",
      fetch: async (_, init) => {
        const { method } = JSON.parse(String(init?.body));
        const row = { gid, status: "complete" };
        if (method === "aria2.tellStatus")
          return Response.json({
            result: ++reads < 3 ? row : { ...row, status: "active" },
          });
        if (method.startsWith("aria2.tell"))
          return Response.json({
            result: method === "aria2.tellStopped" ? [row] : [],
          });
        writes.push(method);
        return Response.json({ result: "OK" });
      },
    });
    const { call, rows, permission, resolve } = await conversation([aria]);
    const pending = call("download_delete", {
      ref: rows[0].ref,
      deleteFiles: false,
    });
    await resolve((await permission()).id, "allow");
    expect((await pending).isError).toBe(true);
    expect(writes).toEqual([]);
  });
  it("previews the live target, pauses the approved same-name task and records a checked receipt", async () => {
    const { call, rows, items, writes, permission, resolve, http } =
      await conversation();
    const ref = rows[1].ref;
    items[1]!.name = "Second live task";
    const pending = call("download_pause", { ref, idempotencyKey: "pause-2" });
    const preview = await permission();
    expect(writes).toEqual([]);
    await resolve(preview.id, "allow");
    const result = await pending;
    expect(preview.input).toMatchObject({
      action: "pause",
      targets: [
        {
          name: "Second live task",
          engine: "qbittorrent",
          ref,
          phase: "downloading",
        },
      ],
    });
    expect(writes).toEqual([["pause", [items[1]!.id]]]);
    expect(result).toMatchObject({
      isError: false,
      value: {
        action: "pause",
        verified: true,
        status: "verified",
        targets: [{ ref, phase: "paused" }],
      },
    });
    expect(result.text).not.toContain(items[1]!.id);
    const audit = await http("audit?method=download_pause");
    expect(audit.entries[0]).toMatchObject({
      result: "ok",
      summary: expect.stringContaining("verified"),
    });
    const receipt = await http(`artifacts/${result.value.artifactId}/content`);
    expect(JSON.parse(receipt.content)).toMatchObject({
      verified: true,
      action: "pause",
    });
  });

  it("requires fresh irreversible confirmation, records denial and never infers disk deletion from queue removal", async () => {
    const { call, items, rows, writes, permission, resolve, http, agent } =
      await conversation();
    const ref = rows[0].ref;
    const remove = (deleteFiles: boolean) =>
      call("download_delete", { ref, deleteFiles });
    agent.setPermissionMode("bypassPermissions");
    const denied = remove(true);
    const preview = await permission();
    expect(preview).toMatchObject({
      risk: "high",
      rememberScopes: [],
      input: {
        action: "delete",
        deleteFiles: true,
        irreversible: expect.stringContaining("disk"),
      },
    });
    expect(
      agent.events().findLast((event) => event.type === "permission_requested")
    ).toMatchObject({
      risk: "high",
      argsSummary: expect.stringContaining("disk"),
    });
    await resolve(preview.id, "deny");
    expect((await denied).isError).toBe(true);
    const deniedAudit = await http("audit?result=denied");
    expect(deniedAudit.entries).toContainEqual(
      expect.objectContaining({
        subjectId: preview.id,
        summary: "download_delete",
      })
    );
    const changed = remove(true);
    const pending = await permission();
    items[0]!.capabilities = ["remove"];
    await resolve(pending.id, "allow");
    const unsupported = {
      isError: true,
      value: {
        code: "download_unsupported",
        message: expect.stringContaining("remove_with_files"),
      },
    };
    expect(await changed).toMatchObject(unsupported);
    expect(await remove(true)).toMatchObject(unsupported);
    for (const args of [
      { ref },
      { ref, deleteFiles: "true" },
      { hashes: [items[0]!.id], deleteFiles: false },
    ])
      expect((await call("download_delete", args)).isError).toBe(true);
    expect(writes).toEqual([]);
    const id = items[0]!.id;
    items[0]!.capabilities = ["remove", "remove_with_files"];
    const files = remove(true);
    await resolve((await permission()).id, "allow");
    expect(await files).toMatchObject({
      value: {
        status: "unverified",
        verified: false,
        queueVerified: true,
        filesVerified: false,
      },
    });
    expect(writes).toEqual([["delete", [id], true]]);
    const onlyTask = call("download_delete", {
      ref: rows[1].ref,
      deleteFiles: false,
    });
    await resolve((await permission()).id, "allow");
    expect(await onlyTask).toMatchObject({
      value: { status: "verified", verified: true, queueVerified: true },
    });
    const replay = await call("download_delete", {
      ref: rows[1].ref,
      deleteFiles: false,
    });
    expect(replay.value).toEqual((await onlyTask).value);
    expect(writes).toHaveLength(2);
  });

  it("keeps a lost write response unknown and returns the same receipt on replay without retrying", async () => {
    const { call, rows, writes, permission, resolve, provider, http } =
      await conversation();
    provider.pause = async (ids) => {
      writes.push(ids);
      throw new Error("timeout private payload");
    };
    const args = { ref: rows[0].ref, idempotencyKey: "pause-once" };
    const pending = call("download_pause", args);
    await resolve((await permission()).id, "allow");
    const result = await pending;
    expect(result).toMatchObject({
      isError: true,
      value: {
        verified: false,
        status: "unknown",
        message: expect.stringContaining("download_list"),
      },
    });
    expect(result.text).not.toContain("private payload");
    expect((await call("download_pause", args)).value).toEqual(result.value);
    expect(
      (await call("download_pause", { ...args, ref: rows[1].ref })).value.code
    ).toBe("idempotency_conflict");
    expect(writes).toHaveLength(1);
    const audit = await http("audit?method=download_pause");
    expect(audit.entries[0]).toMatchObject({
      result: "error",
      summary: expect.stringContaining("unknown"),
    });
    const receipt = await http(`artifacts/${result.value.artifactId}/content`);
    expect(JSON.parse(receipt.content)).toMatchObject({
      verified: false,
      status: "unknown",
    });
  });

  it("never verifies removal when the downloader returns a malformed or ambiguous status", async () => {
    const { call, rows, items, permission, resolve, provider } =
      await conversation();
    const qb = new QBittorrentDownloadProvider({
      baseUrl: "https://qb.example",
      username: "a",
      password: "b",
      fetch: async (url) =>
        String(url).endsWith("auth/login")
          ? new Response("Ok.", { headers: { "set-cookie": "SID=test;" } })
          : Response.json({ error: "offline" }),
    });
    const read = provider.get;
    for (const [engine, message] of [
      ["qbittorrent", "offline"],
      ["aria2", "method not found"],
      ["aria2", "GID 0000000000000001 is not found"],
      ["aria2", "empty write response"],
    ] as const) {
      const aria = new Aria2DownloadProvider({
        baseUrl: "https://aria.example",
        fetch: async (_, init) => {
          if (message !== "empty write response")
            return Response.json({ error: { message } });
          const { method } = JSON.parse(String(init?.body));
          return Response.json(
            method === "aria2.tellStatus"
              ? { result: { gid: "1234567890abcdef", status: "complete" } }
              : {}
          );
        },
      });
      provider.get = read;
      items[0]!.engine = engine;
      if (engine === "aria2") {
        items[0]!.id = items[0]!.hash = "1234567890abcdef";
        items[0]!.phase = items[0]!.state = "completed";
        items[0]!.capabilities = ["remove"];
      }
      const { ref } =
        engine === "qbittorrent"
          ? rows[0]
          : (await call("download_list", { view: "full" })).value.downloads[0];
      provider.remove = async () => {
        if (message === "empty write response") {
          await aria.remove(["1234567890abcdef"], false);
          provider.get = async () => undefined;
          return;
        }
        provider.get = () =>
          engine === "qbittorrent"
            ? qb.get(items[0]!.id)
            : aria.get("1234567890abcdef");
      };
      const pending = call("download_delete", { ref, deleteFiles: false });
      await resolve((await permission()).id, "allow");
      expect(await pending).toMatchObject({
        isError: true,
        value: { verified: false, status: "unknown" },
      });
    }
  });

  it("retires all old references when a torrent is re-added under the same hash", async () => {
    const { call, items, writes } = await conversation();
    const list = async () =>
      (await call("download_list", { view: "full" })).value.downloads[0].ref;
    const task = items[0]!;
    task.addedAt = "2026-01-01T00:00:00Z";
    const a = await list();
    const b = await list();
    task.addedAt = "2026-01-01T00:01:00Z";
    expect((await call("download_pause", { ref: a })).value.code).toBe(
      "download_ref_invalid"
    );
    expect(
      (await call("download_status", { ref: await list() })).value.addedAt
    ).toBe(task.addedAt);
    task.addedAt = "2026-01-01T00:00:00Z";
    expect((await call("download_pause", { ref: b })).value.code).toBe(
      "download_ref_invalid"
    );
    expect(writes).toEqual([]);
  });

  it("rejects a target changed during approval even when the displayed path stays the same", async () => {
    const { call, rows, items, writes, permission, resolve } =
      await conversation();
    const ref = rows[0].ref;
    items[0]!.savePath = "/" + items[0]!.id;
    const pending = call("download_pause", { ref });
    const preview = await permission();
    items[0]!.savePath = "/" + ref;
    await resolve(preview.id, "allow");
    expect(await pending).toMatchObject({
      isError: true,
      value: { code: "download_changed" },
    });
    expect(writes).toEqual([]);
  });

  it("rejects stale or unsupported targets before asking and again after approval", async () => {
    const {
      call,
      rows,
      writes,
      items,
      permission,
      resolve,
      clock,
      connection,
      provider,
      agent,
    } = await conversation();
    let ref = rows[0].ref;
    const pause = () => call("download_pause", { ref });
    const invalid = {
      isError: true,
      value: {
        code: "download_ref_invalid",
        message: expect.stringContaining("download_list"),
      },
    };
    const unsupported = {
      isError: true,
      value: {
        code: "download_unsupported",
        message: expect.stringContaining("pause"),
      },
    };
    expect(
      await call("download_pause", { ref: "forged secret" })
    ).toMatchObject(invalid);
    const read = provider.get;
    provider.get = async () => {
      throw new Error("offline: private token");
    };
    expect(await pause()).toMatchObject({
      value: { code: "download_unavailable" },
    });
    provider.get = async () => undefined;
    expect(await pause()).toMatchObject(invalid);
    provider.get = read;
    items[0]!.capabilities = ["remove"];
    expect(await pause()).toMatchObject(invalid);
    ref = (await call("download_list", { view: "full" })).value.downloads[0]
      .ref;
    expect(await pause()).toMatchObject(unsupported);
    items[0]!.capabilities = ["pause"];
    connection.capabilities = [];
    expect(await pause()).toMatchObject(unsupported);
    connection.capabilities = ["download_pause"];
    expect(
      agent.events().filter((event) => event.type === "permission_requested")
    ).toEqual([]);
    for (const change of ["capability", "revision", "expiry"]) {
      const fresh = (await call("download_list", { view: "full" })).value
        .downloads[0];
      const pending = call("download_pause", { ref: fresh.ref });
      const preview = await permission();
      if (change === "capability") items[0]!.capabilities = ["resume"];
      if (change === "revision") connection.connectionRevision = "2";
      if (change === "expiry") clock.time += 300_000;
      await resolve(preview.id, "allow");
      expect(await pending).toMatchObject(
        change === "capability" ? unsupported : invalid
      );
      items[0]!.capabilities = ["pause"];
    }
    expect(writes).toEqual([]);
  });
});
