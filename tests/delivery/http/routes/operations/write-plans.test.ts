import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createThebeAgent } from "../../../../../src/agent/index.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { downloadItem } from "../../../../support/download-item.ts";
import { createThebeHttpHandler } from "../../../../../src/delivery/http/handler.ts";

type Preview = { id: string; digest: string };
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function setup(
  dir?: string,
  engine: "qbittorrent" | "aria2" = "qbittorrent"
) {
  let time = Date.now();
  const tasks = [1, 2, 3].map((i) =>
    downloadItem({
      engine,
      hash: String(i).repeat(engine === "aria2" ? 16 : 40),
      name: "Movie " + i + " password=private value",
      state: "downloading",
      progress: 0.2,
      badges: ["no_progress"],
      capabilities: ["pause", "remove", "remove_with_files"],
    })
  );
  const get = vi.fn(async (id: string) => tasks.find((t) => t.hash === id));
  const pause = vi.fn(async ([id]: string[]) => {
    tasks.find((t) => t.hash === id)!.phase = "paused";
  });
  const remove = vi.fn(async ([id]: string[]) => {
    tasks.splice(
      tasks.findIndex((t) => t.hash === id),
      1
    );
  });
  function start() {
    const fake = createFakeRuntime();
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: {
        listContainers: vi.fn(),
        inspectContainer: vi.fn(),
        getContainerLogs: vi.fn(),
        getStatusSummary: vi.fn(),
      },
      pipeline: {
        downloads: {
          service: engine,
          list: async () => tasks,
          get,
          pause,
          remove,
          add: vi.fn(),
        },
      },
      now: () => new Date(time),
      agentStoreDir: dir,
      auditPath: dir && join(dir, "audit.jsonl"),
    });
    const handler = createThebeHttpHandler({
      version: "test",
      agent,
      token: "owner",
    });
    const request = (path = "", body?: object, token = "owner") =>
      handler.handle(
        new Request("http://127.0.0.1/v1/write-plans" + path, {
          method: body ? "POST" : "GET",
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
          body: body && JSON.stringify(body),
        })
      );
    return { fake, agent, request };
  }
  const { fake, agent, request } = start();
  const { thebeSessionId } = await agent.createSession();
  const call = async (name: string, args: unknown) => {
    fake.queueTurns([{ kind: "tools", calls: [{ name, args }] }]);
    await agent.prompt("Manage downloads", { thebeSessionId });
    return fake.inboundToolResults().at(-1)!;
  };
  const refs = (await call("download_list", {})).text.match(/dl_[\da-f]{32}/g)!;
  const steps = [
    {
      id: "second",
      action: "download_delete",
      deleteFiles: false,
      ref: refs[1],
      dependsOn: ["first"],
    },
    { id: "first", action: "download_pause", ref: refs[0] },
    { id: "other", action: "download_pause", ref: refs[2] },
  ];
  const submit = (input: unknown = steps) =>
    call("write_plan_submit", { steps: input, idempotencyKey: "order-1" });
  const list = async () =>
    ((await (await request()).json()) as { plans: [Preview, ...Preview[]] })
      .plans;
  return {
    agent,
    fake,
    thebeSessionId,
    request,
    submit,
    list,
    steps,
    tasks,
    pause,
    remove,
    get,
    start,
    expire: () => {
      time += 300_000;
    },
  };
}

describe("one-shot write plans", () => {
  it("returns pending to the session after a read-only preview and exposes only redacted, ordered steps to the owner", async () => {
    const { agent, thebeSessionId, submit, request, list, pause, remove, get } =
      await setup();
    const result = await submit();
    expect(result.text).toContain("pending");
    expect(agent.pendingPermissionIds()).toEqual([]);
    expect((await request("", undefined, "anonymous")).status).toBe(401);
    const [plan] = await list();
    expect(plan).toMatchObject({
      status: "pending",
      sessionId: thebeSessionId,
      steps: [
        {
          id: "first",
          target: { instanceId: "qbittorrent", phase: "downloading" },
          selected: true,
        },
        { id: "other", selected: true },
        {
          id: "second",
          dependsOn: ["first"],
          irreversible: true,
          impact: expect.stringContaining("files"),
        },
      ],
    });
    expect(result.text).toContain(plan.id);
    expect(result.text).not.toContain(plan.digest);
    expect(JSON.stringify(plan)).not.toMatch(/private|1{40}|fingerprint/);
    expect(get).toHaveBeenCalledTimes(3);
    expect(pause).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
  it("consumes a preview once and verifies each result in dependency order despite concurrent approvals and retries", async () => {
    const { submit, list, request, pause, remove, get, tasks } = await setup();
    await submit();
    await submit();
    const plans = await list();
    expect(plans).toHaveLength(1);
    const [{ id, digest }] = plans;
    const approve = () =>
      request("/" + id + "/resolve", { response: "allow", digest });
    const replies = await Promise.all([approve(), approve()]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    const plan = await replies.find((r) => r.ok)!.json();
    expect(plan).toMatchObject({
      status: "succeeded",
      steps: [
        {
          status: "verified",
          receipt: {
            phase: "paused",
            verified: true,
            idempotencyKey: id + "-first",
          },
        },
        { status: "verified", receipt: { phase: "paused", verified: true } },
        { status: "verified", receipt: { present: false, verified: true } },
      ],
    });
    expect(pause.mock.calls.map(([ids]) => ids)).toEqual([
      [tasks[0]!.id],
      [tasks[1]!.id],
    ]);
    expect(pause).toHaveBeenCalledBefore(remove);
    expect(
      get.mock.calls.filter(([id]) => id === tasks[0]!.id).length
    ).toBeGreaterThanOrEqual(3);
    expect((await approve()).status).toBe(409);
    expect((await submit()).text).toContain("succeeded");
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      ["2".repeat(40)],
      false,
      expect.any(Function)
    );
  });
  it("consumes the old preview before refreshing a new selection and excludes descendants until a new confirmation", async () => {
    const { submit, list, request, pause, remove, get, tasks } = await setup();
    await submit();
    const [{ id, digest }] = await list();
    const resolve = (digest: string) =>
      request("/" + id + "/resolve", { response: "allow", digest });
    tasks[2]!.name = "Updated target";
    const { promise, resolve: finish } = deferred();
    const started = deferred();
    get.mockImplementationOnce(async (id) => {
      started.resolve();
      await promise;
      return tasks.find((t) => t.id === id);
    });
    const editing = request("/" + id + "/preview", {
      digest,
      selected: ["second", "other"],
    });
    const first = await Promise.race([
      started.promise.then(() => "started"),
      editing.then((r) => r.status),
    ]);
    expect(first).toBe("started");
    expect((await resolve(digest)).status).toBe(409);
    finish();
    const next = (await (await editing).json()) as Preview;
    expect(next.digest).not.toEqual(digest);
    expect(next).toMatchObject({
      status: "pending",
      steps: [
        {
          id: "first",
          selected: false,
          status: "skipped",
          reason: "deselected",
        },
        { id: "other", selected: true, target: { name: "Updated target" } },
        {
          id: "second",
          selected: false,
          status: "skipped",
          reason: "dependency",
        },
      ],
    });
    expect((await resolve(digest)).status).toBe(409);
    expect(pause).not.toHaveBeenCalled();
    expect((await resolve(next.digest)).status).toBe(200);
    expect(pause).toHaveBeenCalledExactlyOnceWith(
      [tasks[2]!.id],
      expect.any(Function)
    );
    expect(remove).not.toHaveBeenCalled();
  });
  it.each(["expired", "denied"])(
    "holds %s plans at zero dispatch",
    async (outcome) => {
      const { submit, list, request, pause, remove, expire } = await setup();
      await submit();
      const [{ id, digest }] = await list();
      const resolve = (response: string) =>
        request("/" + id + "/resolve", { response, digest });
      if (outcome === "expired") expire();
      else expect((await resolve("deny")).status).toBe(200);
      expect((await resolve("allow")).status).toBe(409);
      expect(await list()).toMatchObject([
        {
          status: outcome,
          steps: [
            { status: outcome },
            { status: outcome },
            { status: outcome },
          ],
        },
      ]);
      expect(pause).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    }
  );
  it.each(["timeout", "changed", "unverified"])(
    "restores exact receipts after %s without retrying or running descendants",
    async (scenario) => {
      const dir = await mkdtemp(join(tmpdir(), "thebe-plans-"));
      try {
        const {
          submit,
          list,
          request,
          tasks,
          pause,
          remove,
          start,
          thebeSessionId,
        } = await setup(dir);
        await submit();
        const [{ id, digest }] = await list();
        if (scenario === "timeout")
          pause.mockRejectedValueOnce(
            new Error("timeout password=secret text")
          );
        if (scenario === "changed") tasks[0]!.name = "Replacement";
        if (scenario === "unverified") pause.mockResolvedValueOnce(undefined);
        const post = "/" + id + "/resolve";
        const body = { response: "allow", digest };
        const result = await (await request(post, body)).json();
        expect(result).toMatchObject({
          status: scenario === "timeout" ? "unknown" : "partial",
          steps: [
            {
              status:
                scenario === "changed"
                  ? "failed"
                  : scenario === "timeout"
                    ? "unknown"
                    : "unverified",
            },
            { status: "verified", receipt: { phase: "paused" } },
            { status: "skipped", reason: "dependency" },
          ],
        });
        const recovered = start();
        expect(await (await recovered.request("/" + id)).json()).toEqual(
          result
        );
        expect((await recovered.request(post, body)).status).toBe(409);
        const audit = await recovered.agent.listAudit({
          sessionId: thebeSessionId,
        });
        expect(audit.entries).toContainEqual(
          expect.objectContaining({
            method: "write_plan.resolve",
            subjectId: id,
            parameterHash: digest,
            result: "error",
            summary: expect.stringContaining(
              scenario === "timeout" ? "unknown" : "partial"
            ),
          })
        );
        expect(JSON.stringify([result, audit])).not.toMatch(
          /private|secret text|1{40}/
        );
        expect(pause).toHaveBeenCalledTimes(scenario === "changed" ? 1 : 2);
        expect(remove).not.toHaveBeenCalled();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  );
  it("recovers an interrupted dispatch as unknown, leaves unstarted steps skipped, and invalidates volatile previews", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-plans-"));
    const release = deferred();
    try {
      const { submit, list, request, pause, start } = await setup(dir);
      await submit();
      const [{ id, digest }] = await list();
      const path = "/" + id;
      const resolve = path + "/resolve";
      const body = { response: "allow", digest };
      const cold = start();
      expect(await (await cold.request(path)).json()).toMatchObject({
        status: "expired",
      });
      expect((await cold.request(resolve, body)).status).toBe(409);
      const entered = deferred();
      pause.mockImplementationOnce(async () => {
        entered.resolve();
        await release.promise;
      });
      const running = request(resolve, body);
      await entered.promise;
      const restarted = start();
      try {
        expect(await (await restarted.request(path)).json()).toMatchObject({
          status: "unknown",
          steps: [
            { status: "unknown", reason: "interrupted" },
            { status: "skipped", reason: "interrupted" },
            { status: "skipped", reason: "interrupted" },
          ],
        });
        expect((await restarted.request(resolve, body)).status).toBe(409);
        expect(pause).toHaveBeenCalledTimes(1);
      } finally {
        release.resolve();
        await running;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("refuses unsupported actions, duplicate targets, cycles, unauthenticated review and a revoked permission", async () => {
    const {
      agent,
      thebeSessionId,
      submit,
      list,
      steps,
      request,
      pause,
      remove,
    } = await setup();
    const open = createThebeHttpHandler({ version: "test", agent });
    expect(
      (await open.handle(new Request("http://127.0.0.1/v1/write-plans"))).status
    ).toBe(401);
    const first = steps[1]!;
    for (const invalid of [
      [{ ...first, action: "container_restart" }],
      [{ ...steps[0], deleteFiles: true }, first],
      [first, { ...first, id: "copy" }],
      [first, { ...steps[2], dependsOn: ["missing"] }],
      [steps[0], { ...first, dependsOn: ["second"] }],
      [{ ...first, id: "sk-private-key" }],
    ])
      expect((await submit(invalid)).isError).toBe(true);
    expect(await list()).toEqual([]);
    await submit();
    const [{ id, digest }] = await list();
    await agent.setSessionPermissionMode(thebeSessionId, "plan");
    const reply = await request("/" + id + "/resolve", {
      response: "allow",
      digest,
    });
    expect(await reply.json()).toMatchObject({
      status: "failed",
      steps: [
        { status: "denied" },
        { status: "denied" },
        { status: "skipped", reason: "dependency" },
      ],
    });
    expect(pause).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
  it("binds HTTP session submissions to the authenticated device, including its credential generation", async () => {
    const { agent, thebeSessionId, steps, fake } = await setup();
    const handler = createThebeHttpHandler({
      version: "test",
      agent,
      token: {
        verify: (token) =>
          token === "scoped"
            ? { name: "owner", scopes: ["mcp:write"] }
            : { name: "owner" },
      },
    });
    const call = (token: string, path: string, body?: object) =>
      handler.handle(
        new Request("http://127.0.0.1/v1/" + path, {
          method: body ? "POST" : "GET",
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
          },
          body: body && JSON.stringify(body),
        })
      );
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "write_plan_submit",
            args: { steps, idempotencyKey: "review" },
          },
        ],
      },
    ]);
    expect(
      (
        await call("phone", "session/" + thebeSessionId + "/prompt", {
          text: "Plan",
        })
      ).ok
    ).toBe(true);
    const {
      plans: [{ id, digest }],
    } = (await (await call("phone", "write-plans")).json()) as {
      plans: [Preview];
    };
    const path = "write-plans/" + id;
    for (const token of ["scoped", "rotated"]) {
      const status = token === "scoped" ? 403 : 404;
      expect((await call(token, path)).status).toBe(status);
      expect(
        (await call(token, path + "/preview", { selected: ["other"], digest }))
          .status
      ).toBe(status);
      expect(
        (await call(token, path + "/resolve", { response: "allow", digest }))
          .status
      ).toBe(status);
    }
    expect(await (await call("rotated", "write-plans")).json()).toEqual({
      plans: [],
    });
    expect(
      (await call("phone", path + "/resolve", { response: "deny", digest }))
        .status
    ).toBe(200);
  });
  it("refuses unfinished aria2 removal even without a file deletion flag and rechecks a stopped entry before dispatch", async () => {
    const { submit, list, tasks, remove, request } = await setup(
      undefined,
      "aria2"
    );
    expect((await submit()).isError).toBe(true);
    expect(await list()).toEqual([]);
    const target = tasks[1]!;
    target.phase = "completed";
    target.capabilities = ["remove"];
    await submit();
    const [{ id, digest }] = await list();
    target.phase = "downloading";
    target.capabilities = ["remove", "remove_with_files", "pause"];
    const response = await request("/" + id + "/resolve", {
      digest,
      response: "allow",
    });
    expect(await response.json()).toMatchObject({ status: "partial" });
    expect(remove).not.toHaveBeenCalled();
  });
});
