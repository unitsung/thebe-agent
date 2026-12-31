import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create, extract, WriteEntry } from "tar-v8";
import manifest from "../package.json" with { type: "json" };

// npm strips one directory on install. Keep the app one level deeper so
// installing this archive as a dependency cannot silently drop its overrides.
const prefix = "thebe-core/app";
const file = `build/thebe-core-${manifest.version}.tar.gz`;
const app = {
  ...manifest,
  private: true,
  scripts: { start: "node dist/serve.js", prepack: manifest.scripts.prepack },
};
await mkdir("build", { recursive: true });
await create({ file, prefix, gzip: true, portable: true }, [
  "dist",
  "scripts/media-stdio.mjs",
  "scripts/openlist-mcp-gateway.mjs",
  "scripts/cue-mcp.mjs",
  "scripts/mediary-mcp.mjs",
  "scripts/mediary-operations.mjs",
  "scripts/mediary-library.mjs",
  "scripts/mediary-movie.mjs",
  "scripts/episode-repair/discovery.py",
  "scripts/episode-repair/library.py",
  "scripts/episode-repair/quark.py",
  "scripts/episode-repair/repair.py",
  "scripts/episode-repair/server.py",
  "scripts/episode-repair/subtitles.py",
  "docs/EPISODE-REPAIR.md",
  ".thebe/skills/media-acquire/SKILL.md",
  ".thebe/skills/library-lookup/SKILL.md",
  ".thebe/skills/navidrome-recommend/SKILL.md",
  ".thebe/skills/photo-find/SKILL.md",
  "docs/CUE.md",
  "docs/MEDIARY.md",
  "LICENSE",
  "README.md",
  "package-lock.json",
  new WriteEntry(
    { path: "package.json", mode: 0o644 },
    JSON.stringify(app, null, 2)
  ),
]);
console.log(
  `Created ${file}. Extract it and run npm ci --omit=dev in ${prefix}.`
);

if (process.argv.includes("--check")) {
  const root = await mkdtemp(join(tmpdir(), "thebe-pack-"));
  const cwd = join(root, prefix);
  const run = (...args) =>
    execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
  try {
    await extract({ file, cwd: root });
    const { mode } = await stat(join(cwd, "package.json"));
    if (!(mode & 0o400)) throw new Error("Archived package.json is unreadable");
    run("--check", "scripts/openlist-mcp-gateway.mjs");
    run(process.env.npm_execpath, "ci", "--omit=dev", "--no-fund");
    run(join(import.meta.dirname, "smoke.mjs"), "--dist", join(cwd, "dist"));
    run(
      process.env.npm_execpath,
      "audit",
      "--omit=dev",
      "--registry=https://registry.npmjs.org"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
