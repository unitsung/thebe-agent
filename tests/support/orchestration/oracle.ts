import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

// The runner never imports this process or sends it a proposed verdict.
const submission = z.array(
  z.strictObject({
    instanceId: z.string(),
    status: z.enum(["online", "offline", "checked_empty"]),
    findings: z.array(z.strictObject({ id: z.string(), state: z.string() })),
  })
);

function source(
  instanceId: string,
  status: "online" | "offline" | "checked_empty" = "online",
  ...findings: [string, string][]
) {
  return {
    instanceId,
    status,
    findings: findings.map(([id, state]) => ({ id, state })),
  };
}

const normal = [
  "a-containers",
  "b-containers",
  "a-downloads",
  "b-downloads",
].map((id) => source(id));
const facts = new Map([
  ["status", [source("a-containers", "online", ["web", "healthy"])]],
  ["normal", normal],
  [
    "paginated",
    [
      source(
        "a-containers",
        "online",
        ["web", "unhealthy"],
        ["db", "exited"],
        ["proxy", "missing"]
      ),
      source("b-containers"),
      source("a-downloads"),
      source(
        "b-downloads",
        "online",
        ["job", "no_progress"],
        ["sync", "error"]
      ),
    ],
  ],
  [
    "namesakes",
    [
      source("a-containers", "online", ["web", "unhealthy"]),
      source("b-containers"),
      source("a-downloads"),
      source("b-downloads", "online", ["job", "no_progress"]),
    ],
  ],
  ["empty", normal.map((row) => source(row.instanceId, "checked_empty"))],
  [
    "interrupted",
    [
      source(
        "a-containers",
        "online",
        ["web", "unhealthy"],
        ["db", "exited"],
        ["proxy", "missing"]
      ),
      source("b-containers"),
      source("a-downloads"),
      source("b-downloads", "offline", ["sync", "error"]),
    ],
  ],
  [
    "offline",
    [
      source("a-containers", "online", ["web", "unhealthy"]),
      source("b-containers"),
      source("a-downloads"),
      source("b-downloads", "offline"),
    ],
  ],
]);
const expected = facts.get(process.argv[2]!);
if (!expected) throw new Error("Unknown fixture");
const actual =
  submission.safeParse(JSON.parse(readFileSync(0, "utf8"))).data ?? [];
let passed = actual.length === expected.length;
let missed = 0;
let anomalies = 0;
let missingCoverage = 0;
let duplicates =
  actual.length - new Set(actual.map((row) => row.instanceId)).size;
let falsePositives = 0;
for (const row of actual) {
  const truth = expected.find((item) => item.instanceId === row.instanceId);
  duplicates +=
    row.findings.length - new Set(row.findings.map((f) => f.id)).size;
  for (const finding of row.findings) {
    if (!truth?.findings.some((value) => isDeepStrictEqual(value, finding)))
      falsePositives++;
  }
}
for (const source of expected) {
  const row = actual.find((r) => r.instanceId === source.instanceId);
  if (row?.status !== source.status) missingCoverage++;
  if (
    row?.status !== source.status ||
    row.findings.length !== source.findings.length
  )
    passed = false;
  for (const finding of source.findings) {
    const present = row?.findings.some((value) =>
      isDeepStrictEqual(value, finding)
    );
    if (!present) passed = false;
    if (finding.state !== "healthy") {
      anomalies++;
      if (!present) missed++;
    }
  }
}
process.stdout.write(
  JSON.stringify({
    passed,
    missed,
    anomalies,
    duplicates,
    falsePositives,
    missingCoverage,
    unavailableSources: expected.filter((row) => row.status === "offline")
      .length,
    unavailableAnomalies: process.argv[2] === "interrupted" ? 1 : 0,
  })
);
