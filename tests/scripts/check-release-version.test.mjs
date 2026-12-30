import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../scripts/check-release-version.mjs", import.meta.url)
);

it("waits for the prepared patch tag before proposing another release", ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "thebe-release-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (key.startsWith("GIT_")) delete env[key];
  const run = (cmd, ...args) =>
    execFileSync(cmd, args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const write = (path, data) =>
    writeFileSync(join(cwd, path), JSON.stringify(data));
  const check = (version, locked = version, manifest = version) => {
    write("package.json", { version });
    write("package-lock.json", {
      version,
      packages: { "": { version: locked } },
    });
    write(".release-please-manifest.json", { ".": manifest });
    return run(process.execPath, script);
  };
  run("git", "init", "-q");
  run(
    "git",
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-m",
    "fixture"
  );
  expect(() => check("0.2.9")).toThrow(/stable tag/);

  const tag = (name) => run("git", "-c", "tag.gpgsign=false", "tag", name);
  tag("v0.2.9");
  tag("v0.3.0-rc.1");
  expect(check("0.2.9")).toBe("prepared=false");
  expect(check("0.2.10")).toBe("prepared=true");
  expect(() => check("0.2.11")).toThrow(/0\.2\.10/);
  expect(() => check("0.3.0")).toThrow(/0\.2\.10/);
  expect(() => check("0.2.10", "0.2.9")).toThrow(/must match/);
  expect(() => check("0.2.10", "0.2.10", "0.2.9")).toThrow(/must match/);
  tag("v0.2.10");
  expect(check("0.2.10")).toBe("prepared=false");
  expect(check("0.2.11")).toBe("prepared=true");
});
