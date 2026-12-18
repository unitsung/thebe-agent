import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import UpstreamSkills from "@deepseek-ai/dsh-upstream-skills";
import { create, WriteEntry } from "tar-v8";
import { expect, it, vi } from "vitest";

const skill = "---\nname: demo\ndescription: Example\n---\nHello.\n";
const files = [
  ["LICENSE", "Sample license\n"],
  ["skills/demo/SKILL.md", skill],
];

async function registerSkill({ onTestFinished }, extraFile) {
  const home = await mkdtemp(join(tmpdir(), "thebe-dsh-skill-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const entry = join(home, "SKILL.md");
  await writeFile(entry, skill);
  const hash = createHash("sha256");
  let bytes = 0;
  const archive = files.map(([path, content]) => {
    bytes += Buffer.byteLength(content);
    hash.update(`${path}\0${Buffer.byteLength(content)}\0${content}`);
    return new WriteEntry({ path: `repo/${path}` }, content);
  });
  archive.push(new WriteEntry({ path: "repo/README.md" }, "Ignored"));
  if (extraFile) archive.push(extraFile);
  const body = await new Response(create({ gzip: true }, archive)).bytes();
  const download = vi.fn(async () => new Response(body));
  vi.stubGlobal("fetch", download);
  onTestFinished(() => vi.unstubAllGlobals());

  const controller = new AbortController();
  const { signal } = controller;
  const ctx = {
    get: () => ({ home, name: "test" }),
    logger: { warn: vi.fn() },
    skills: {
      registerProvider(build) {
        build({ signal, invalidate() {} });
        return () => controller.abort();
      },
    },
  };
  const config = {
    skillsUrls: ["https://fixture.invalid"],
    skillsTimeoutMs: 3000,
  };
  const handle = UpstreamSkills.prototype.register.call(
    { ctx, config },
    {
      name: "demo",
      entry,
      set: {
        repository: "test/fixture",
        commit: "a".repeat(40),
        directory: "skills",
        exclude: [],
        license: "LICENSE",
        bytes,
        sha256: hash.digest("hex"),
      },
    }
  );
  onTestFinished(() => handle.dispose());
  return { handle, signal, download };
}

it("installs and caches only the pinned DSH skill files", async (context) => {
  const { handle, signal, download } = await registerSkill(context);
  await handle.install(signal);
  expect((await readdir(handle.directory)).sort()).toEqual([
    "LICENSE",
    "skills",
  ]);
  for (const [path, data] of files) {
    expect(await readFile(join(handle.directory, path), "utf8")).toBe(data);
  }
  await handle.install(signal);
  expect(download).toHaveBeenCalledOnce();
});

it("rejects extra skill files after the download ends even when the pinned files match", async (context) => {
  const extra = new WriteEntry({ path: "repo/skills/demo/notes.txt" }, "Notes");
  const { handle, signal } = await registerSkill(context, extra);
  await expect(handle.install(signal)).rejects.toMatchObject({
    cause: { message: expect.stringContaining("exceed") },
  });
  expect(handle.installed()).toBe(false);
});
