import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";
import { mediaResume } from "../../../src/agent/orchestration/media-resume.ts";
import { submittedMediaRead } from "../../../src/agent/orchestration/media-progress.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function storage() {
  const dir = mkdtempSync(join(tmpdir(), "thebe-receipts-"));
  dirs.push(dir);
  const open = (owner = "home", origin = "local", now = Date.now()) =>
    mediaResume(
      dir,
      owner,
      () => origin,
      () => now
    );
  const file = () =>
    join(dir, "media-resume", readdirSync(join(dir, "media-resume"))[0]!);
  return { open, file };
}
const tools = new Set(mediaReads);
const resume = { intent: "resume" };
// Counts and sizes from the NAS checks. Local identifiers are deliberately replaced.
it("reopens the exact OpenStrm execution after restart, never the newest sync", async () => {
  const { open } = storage();
  const executionId = randomUUID(),
    taskId = randomUUID(),
    startedAt = "2026-12-15 00:16:00";
  const snapshot = {
    executionId,
    startedAt,
    task: { id: taskId },
    status: "completed",
    total: 56,
    done: 56,
    failed: 0,
    deletedLocal: 0,
  };
  const history = {
    total: 1,
    executions: [{ executionId, taskId, startedAt }],
  };
  const read = vi.fn(async (name: string) =>
    name.endsWith("history") ? history : snapshot
  );
  const query = { intent: "progress", provider: "openstrm" };
  expect(await checkMedia(query, tools, read, undefined, open())).toMatchObject(
    { status: "observed" }
  );
  read.mockClear();
  expect(
    await checkMedia(resume, tools, read, undefined, open())
  ).toMatchObject({
    status: "observed",
    results: { resumed: "openstrm", openstrm: { done: 56 } },
  });
  expect(read.mock.calls).toEqual([
    ["mcp__openstrm__sync_status", { executionId, waitSeconds: 0 }],
  ]);
  for (const changed of [
    { executionId: randomUUID() },
    { task: { id: randomUUID() } },
  ]) {
    expect(
      await checkMedia(
        resume,
        tools,
        async () => ({ ...snapshot, ...changed }),
        undefined,
        open()
      )
    ).toMatchObject({ status: "target_changed" });
  }
});

it("checks only the original OpenList file, rejects replacements and omits paths from results", async () => {
  const { open, file } = storage();
  const name = randomUUID() + ".mkv",
    path = "/Movies/" + name;
  const target = {
    name,
    is_dir: false,
    size: 3192440731,
    modified: new Date().toISOString(),
  };
  const provider = "openlist";
  const result = await checkMedia(
    { intent: "progress", provider, path },
    tools,
    async () => target,
    undefined,
    open()
  );
  expect(result).toMatchObject({
    status: "observed",
    results: { openlist: { bytes: target.size } },
  });
  expect(JSON.stringify(result)).not.toContain(name);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  const runId = randomUUID();
  open().save({ intent: "progress", runId });
  const read = vi.fn(async () => ({ ...target, size: target.size + 1 }));
  expect(
    await checkMedia({ ...resume, provider }, tools, read, undefined, open())
  ).toMatchObject({ status: "target_changed" });
  expect(read).toHaveBeenCalledWith("mcp__openlist__fs_get", { path });
  expect(open().find()).toMatchObject({ name: "mediary" });
  for (const bad of [
    "/../video.mkv",
    "/a?token=b",
    "https://example.test/media",
    "/a/%2e%2e/b",
  ])
    expect(open().save({ intent: "progress", provider, path: bad })).toBe(
      false
    );
});

it("retains only the accepted Mediary reference across an interrupted read and rejects replay arguments", async () => {
  const { open, file } = storage();
  const runId = randomUUID(),
    selection = randomUUID();
  const action = "mcp__mediary__acquire";
  expect(
    submittedMediaRead(action, { selection }, { status: "denied", runId })
  ).toBeUndefined();
  expect(
    open().save(
      submittedMediaRead(action, { selection }, { status: "requested", runId })
    )
  ).toBe(true);
  expect(readFileSync(file(), "utf8")).not.toContain(selection);
  const read = vi.fn(async () => ({ attempts: 3, kept: 1, retained: true }));
  expect(
    await checkMedia({ ...resume, runId }, tools, read, undefined, open())
  ).toMatchObject({ status: "invalid_request" });
  expect(
    await checkMedia(resume, new Set(), read, undefined, open())
  ).toMatchObject({ status: "unavailable" });
  expect(read).not.toHaveBeenCalled();
  expect(
    await checkMedia(
      resume,
      tools,
      async () => {
        throw Error("timeout");
      },
      undefined,
      open()
    )
  ).toMatchObject({
    status: "incomplete",
    results: { recovery: { resubmit: false } },
  });
  expect(
    await checkMedia(resume, tools, read, undefined, open())
  ).toMatchObject({ status: "observed", results: { mediary: { kept: 1 } } });
  expect(read.mock.calls).toEqual([["mcp__mediary__evidence", { runId }]]);
});

it("does not recover another owner, changed service, expired task or malformed record", async () => {
  const { open, file } = storage();
  open().save({ intent: "progress", runId: randomUUID() });
  const read = vi.fn();
  for (const [journal, status] of [
    [open("other"), "no_checkpoint"],
    [open("home", "changed"), "configuration_changed"],
    [open("home", "local", Date.now() + 8 * 86400000), "no_checkpoint"],
  ] as const)
    expect(await checkMedia(resume, tools, read, undefined, journal)).toEqual({
      status,
    });
  writeFileSync(file(), "[");
  expect(await checkMedia(resume, tools, read, undefined, open())).toEqual({
    status: "checkpoint_unavailable",
  });
  expect(read).not.toHaveBeenCalled();
});

it("restores only an accepted episode's read, without replaying selection or preview", async () => {
  const { open } = storage();
  const action = "mcp__episodes__apply";
  const args = {
    title: "万神殿",
    season: 1,
    episode: 7,
    selection: randomUUID(),
  };
  expect(
    submittedMediaRead(action, args, { status: "accepted", episode: 8 })
  ).toBeUndefined();
  expect(
    open().save(
      submittedMediaRead(action, args, { status: "accepted", episode: 7 })
    )
  ).toBe(true);
  expect(open().find("episodes")).toMatchObject({
    status: "ready",
    request: { intent: "receipt", query: args.title, episode: 7 },
  });
  const read = vi.fn(async () => {
    throw Error("denied");
  });
  expect(
    await checkMedia(resume, tools, read, undefined, open())
  ).toMatchObject({
    status: "incomplete",
    checked: ["emby_search"],
    results: { resumed: "episodes", recovery: { resubmit: false } },
  });
  expect(read).toHaveBeenCalledOnce();
});
