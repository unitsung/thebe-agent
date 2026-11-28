#!/usr/bin/env node
/**
 * Generate a Keep a Changelog draft from Conventional Commits (including commit body bullets).
 *
 * Usage:
 *   node scripts/changelog-draft.mjs
 *   node scripts/changelog-draft.mjs --since <git-ref>
 *   node scripts/changelog-draft.mjs --from-tag
 *   node scripts/changelog-draft.mjs --version 0.2.0
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const CONVENTIONAL_RE =
  /^(?<type>[a-z]+)(?:\((?<scope>[^)]+)\))?(?<breaking>!)?:\s*(?<subject>.+)$/;

const SECTION_FOR_TYPE = {
  feat: "Added",
  fix: "Fixed",
  perf: "Changed",
  refactor: "Changed",
  revert: "Changed",
};

function runGit(args) {
  try {
    return execFileSync("git", args, {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function parseArgs(argv) {
  const opts = {
    since: null,
    fromTag: false,
    version: null,
    includeAll: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--since" && argv[i + 1]) {
      opts.since = argv[++i];
    } else if (arg === "--from-tag") {
      opts.fromTag = true;
    } else if (arg === "--version" && argv[i + 1]) {
      opts.version = argv[++i];
    } else if (arg === "--include-all") {
      opts.includeAll = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/changelog-draft.mjs [--since <ref>] [--from-tag] [--version <ver>] [--include-all]"
      );
      process.exit(0);
    }
  }
  return opts;
}

function resolveSince(opts) {
  if (opts.since) return opts.since;
  if (opts.fromTag) return runGit(["describe", "--tags", "--abbrev=0"]) || null;
  const lastChangelog = runGit([
    "log",
    "-n",
    "1",
    "--format=%H",
    "--",
    "CHANGELOG.md",
  ]);
  if (lastChangelog) return lastChangelog;
  return runGit(["describe", "--tags", "--abbrev=0"]) || null;
}

function extractBullets(body) {
  const bullets = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (
      line.startsWith("Signed-off-by:") ||
      line.startsWith("Co-authored-by:") ||
      line.startsWith("BREAKING CHANGE:")
    ) {
      continue;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      bullets.push(line.slice(2).trim());
    }
  }
  return bullets;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const since = resolveSince(opts);
  const revRange = since ? `${since}..HEAD` : "HEAD";
  const raw = runGit([
    "log",
    revRange,
    "--no-merges",
    "--format=%h%x1f%s%x1f%b%x1e",
  ]);

  const sections = {
    "Breaking Changes": [],
    Added: [],
    Changed: [],
    Fixed: [],
    Other: [],
  };

  for (const record of raw.split("\x1e")) {
    const trimmed = record.trim();
    if (!trimmed) continue;
    const [shortHash = "", subjectLine = "", body = ""] = trimmed.split("\x1f");
    const match = CONVENTIONAL_RE.exec(subjectLine.trim());
    if (!match?.groups) {
      if (opts.includeAll) {
        sections.Other.push(
          `- ${subjectLine.trim()} (\`${shortHash.trim()}\`)`
        );
      }
      continue;
    }

    const { type, scope, breaking: bang, subject } = match.groups;
    const isBreaking = Boolean(bang) || body.includes("BREAKING CHANGE:");
    let target = SECTION_FOR_TYPE[type] ?? null;
    if (!target && !isBreaking) {
      if (opts.includeAll) {
        target = "Other";
      } else {
        continue;
      }
    }

    const prefix = scope ? `**${scope}**: ` : "";
    const lines = [`- ${prefix}${subject.trim()} (\`${shortHash.trim()}\`)`];
    for (const bullet of extractBullets(body)) {
      lines.push(`  - ${bullet}`);
    }
    const entry = lines.join("\n");

    if (isBreaking) {
      sections["Breaking Changes"].push(entry);
    } else if (target) {
      sections[target].push(entry);
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  console.log(
    opts.version ? `## [${opts.version}] - ${today}` : "## [Unreleased]"
  );
  if (since) {
    console.log(`<!-- range: ${since}..HEAD -->`);
  }
  console.log();

  let emitted = false;
  for (const title of [
    "Breaking Changes",
    "Added",
    "Changed",
    "Fixed",
    "Other",
  ]) {
    const items = sections[title];
    if (items.length === 0) continue;
    emitted = true;
    console.log(`### ${title}\n`);
    for (const item of items) {
      console.log(item);
    }
    console.log();
  }

  if (!emitted) {
    console.log("_No user-facing commits found in range._");
  }
}

main();
