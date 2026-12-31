import { mkdtemp, realpath, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { keptCount, movieWorkflow } from "../../../scripts/mediary-movie.mjs";

it("excludes only known empty failures from retention counts", () => {
  const first = { status: "succeeded", materialized: 1, kept: 0 };
  const failed = { status: "failed", materialized: 0, kept: null };
  const kept = { ...first, kept: 1 };
  expect(keptCount([first, failed, kept])).toBe(1);
  expect(keptCount([kept, { ...failed, materialized: 1 }])).toBeNull();
  expect(keptCount([kept, { ...first, kept: null }])).toBeNull();
  expect(keptCount([])).toBeNull();
});

const work = { query: "Sample", year: 1902, tmdbId: 775, drive: "quark" };
async function setup({ onTestFinished }) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "movie-")));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });
  vi.stubEnv("MEDIARY_STRM_ROOT", dir);
  vi.stubEnv("MEDIARY_OPENLIST_PLAYER", "https://media.example.org");
  const config = {
    drive: "quark",
    storageId: "one",
    stateDir: join(dir, "state"),
  };
  const file = { source: "/Movies/sample.mp4", size: 300 };
  const target = "Sample (1902) [tmdbid-775]/Sample (1902) [tmdbid-775].strm";
  const acquire = vi.fn(async () => ({ status: "requested", runId: "one" }));
  const services = {
    ready: vi.fn(async () => true),
    locate: vi.fn(async () => file),
    indexed: vi.fn(async () => "12"),
    refresh: vi.fn(),
  };
  const run = vi.fn(async (name) => {
    if (name === "metadata")
      return {
        title: work.query,
        type: "movie",
        year: work.year,
        tmdbId: work.tmdbId,
        state: acquire.mock.calls.length ? "acquired" : "untracked",
      };
    if (name === "evidence") return { retained: true, kept: 1 };
    if (name === "organize_preview")
      return { ...file, target, nfo: true, selection: "once" };
    if (name === "organize_apply") {
      await mkdir(join(dir, target.split("/")[0]));
      await writeFile(
        join(dir, target),
        "https://media.example.org/p/Movies/sample.mp4?sign=example:0\n"
      );
      await writeFile(
        join(dir, target.replace(".strm", ".nfo")),
        '<uniqueid type="tmdb" default="true">775</uniqueid>'
      );
      return { ...file, target, nfo: true, status: "created" };
    }
    throw Error("unexpected operation");
  });
  const create = (override = {}) =>
    movieWorkflow({
      config: { ...config, ...override },
      run,
      acquire,
      selected: () => ({ storageId: "one" }),
      services,
    });
  return { create, services, acquire, run };
}

it("reserves a movie before dispatch and never resubmits an unconfirmed order", async (ctx) => {
  const { create, acquire } = await setup(ctx);
  acquire.mockRejectedValueOnce(Error("offline"));
  await expect(create().start(work)).rejects.toThrow("offline");
  for (const resume of [true, false])
    expect(await create().start(work, resume)).toMatchObject({
      status: "submission_unconfirmed",
    });
  expect(acquire).toHaveBeenCalledOnce();
});

it("resumes a saved receipt after an outage without another order or duplicate publication", async (ctx) => {
  const { create, acquire, services, run } = await setup(ctx);
  services.locate.mockRejectedValueOnce(Error("offline"));
  const first = create();
  await first.start(work);
  expect(await first.status(775, true)).toMatchObject({
    status: "review_required",
  });
  expect(await create({ folderId: "changed" }).start(work, true)).toEqual({
    status: "configuration_changed",
  });
  expect(await create().start({ ...work, year: 1903 }, true)).toMatchObject({
    status: "resume_required",
  });
  const second = create();
  await second.start(work, true);
  expect(await second.status(775, true)).toMatchObject({
    status: "indexed",
    itemId: "12",
  });
  expect(await create().start(work)).toMatchObject({ status: "indexed" });
  expect(acquire).toHaveBeenCalledOnce();
  expect(
    run.mock.calls.filter(([name]) => name === "organize_apply")
  ).toHaveLength(1);
});

it("stops on an existing target or changed source before making local files", async (ctx) => {
  const { create, services, acquire, run } = await setup(ctx);
  services.ready.mockResolvedValueOnce(false);
  expect(await create().start(work)).toEqual({ status: "review_existing" });
  expect(acquire).not.toHaveBeenCalled();
  services.locate.mockResolvedValueOnce({
    source: "/Movies/other.mp4",
    size: 300,
  });
  const w = create();
  await w.start(work);
  expect(await w.status(775, true)).toMatchObject({ status: "review_source" });
  expect(run.mock.calls.some(([name]) => name === "organize_apply")).toBe(
    false
  );
  expect(services.refresh).not.toHaveBeenCalled();
});
