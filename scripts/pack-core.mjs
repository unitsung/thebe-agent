import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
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
  "LICENSE",
  "README.md",
  "package-lock.json",
  "compat/dsh-tar/index.js",
  "compat/dsh-tar/package.json",
  new WriteEntry({ path: "package.json" }, JSON.stringify(app, null, 2)),
  // A developer's project .npmrc may contain credentials.
  new WriteEntry({ path: ".npmrc" }, "install-links=true\n"),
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
    run(process.env.npm_execpath, "ci", "--omit=dev", "--no-fund");
    run(process.env.npm_execpath, "ls", "tar", "tar-v8");
    const installed = createRequire(join(cwd, "package.json"));
    const skills = createRequire(
      installed.resolve("@deepseek-ai/dsh-upstream-skills")
    );
    const reader = createRequire(skills.resolve("tar"));
    assert.equal(reader("./package.json").name, "@thebe/dsh-tar-reader");
    assert.match(reader("tar-v8/package.json").version, /^8\./);
    const { DeepSeekHarness } = installed("@deepseek-ai/dsh-sdk-client");
    const sdk = new DeepSeekHarness({
      dshHome: join(root, "home"),
      processCwd: cwd,
    });
    try {
      await sdk.start();
      console.log("DSH SDK handshake passed");
    } finally {
      await sdk.close();
    }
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
