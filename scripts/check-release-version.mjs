import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const { version } = read("package.json");
const lock = read("package-lock.json");
const manifest = read(".release-please-manifest.json");
if (
  version !== lock.version ||
  version !== lock.packages?.[""]?.version ||
  version !== manifest["."]
) {
  throw new Error("Package, lockfile and release manifest versions must match");
}

const latest = execFileSync(
  "git",
  ["tag", "--list", "--sort=-v:refname", "v*"],
  {
    encoding: "utf8",
  }
)
  .split("\n")
  .find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
if (!latest)
  throw new Error("Fetch the stable tags before preparing a release");

const base = latest.slice(1);
const [major, minor, patch] = base.split(".");
const next = `${major}.${minor}.${BigInt(patch) + 1n}`;
if (version !== base && version !== next) {
  throw new Error(
    `Expected published ${base} or its next patch ${next}, got ${version}`
  );
}

// Release Please treats even an untagged manifest version as a previous release.
console.log(`prepared=${version === next}`);
