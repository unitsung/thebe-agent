import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect } from "vitest";

const script = fileURLToPath(
  new URL("../../scripts/check-commit-messages.sh", import.meta.url)
);

it("rejects tool names in subjects, bodies and co-author trailers", ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "agent-message-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const check = (message) => {
    writeFileSync(join(cwd, "message"), message);
    execFileSync("bash", [script, "--edit", "message"], { cwd, stdio: "pipe" });
  };
  check(
    "fix(core): validate input\n\nSigned-off-by: Example <dev@example.org>"
  );
  for (const message of [
    "fix(core): CLAUDE",
    "fix(core): test\n\nvia cLaUdE",
    "fix(core): test\n\nCo-Authored-By: Claude Code <bot@example.org>",
  ]) {
    expect(() => check(message)).toThrow(/Rejected commit message/);
  }
});

it("checks older commits even when the tip is clean and ignores deletion refs", ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "agent-history-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (key.startsWith("GIT_")) delete env[key];
  const run = (cmd, args, input) =>
    execFileSync(cmd, args, { cwd, env, input, stdio: "pipe" });
  run("git", ["init", "-q"]);
  const commit = (message) =>
    run("git", [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-m",
      message,
    ]);
  commit("docs: mention Claude");
  commit("docs: clean tip");
  const zero = "0".repeat(40);
  const deletion = `(delete) ${zero} refs/heads/old HEAD\n`;
  run("bash", [script, "--push"], deletion);
  expect(() =>
    run(
      "bash",
      [script, "--push"],
      deletion + `HEAD HEAD refs/heads/dev ${zero}\n`
    )
  ).toThrow(/Rejected commit/);
  expect(() => run("bash", [script, "--ci"])).toThrow(/Rejected commit/);
});
