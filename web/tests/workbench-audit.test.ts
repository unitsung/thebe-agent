import { expect, it } from "vitest";
import {
  auditCsv,
  auditRecords,
  blankFilters,
  logPath,
  operationRecords,
  receiptCsv,
  receiptFields,
} from "../admin/pages/operations/audit-export.ts";

const timestamp = "2027-01-01T01:02:03.000Z";
const row = {
  id: "event",
  method: "mcp/call",
  sessionId: "a & b",
  timestamp,
  result: "denied",
  durationMs: 0,
};
const artifact = {
  artifactId: "r-1",
  createdAt: timestamp,
  updatedAt: timestamp,
  contentType: "application/json",
  kind: "operation_receipt" as const,
  title: "download_delete",
  sessionId: row.sessionId,
  sizeBytes: 10,
};

it("scopes audit pages to applied filters and rejects mismatched pages or repeated cursors", () => {
  const filters = {
    ...blankFilters,
    method: " mcp/call ",
    result: "denied",
    sessionId: " a & b ",
  };
  const url = new URL(logPath(filters, false, "123"), "https://localhost");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    limit: "25",
    cursor: "123",
    sessionId: "a & b",
    method: "mcp/call",
    result: "denied",
  });
  const page = { entries: [row], nextCursor: "9" };
  expect(auditRecords(page, ["123"], filters)).toEqual(page);
  expect(() => auditRecords(page, ["9"], filters)).toThrow();
  expect(() =>
    auditRecords(page, [], { ...filters, sessionId: "other" })
  ).toThrow();
  expect(() =>
    auditRecords({ entries: [{ ...row, identity: {} }] }, [], filters)
  ).toThrow();
});

it("exports only allowlisted metadata with spreadsheet-safe quoting", () => {
  const result = auditCsv([
    {
      ...row,
      result: "denied",
      identity: " =SUM(1,2)",
      source: 'a"b',
      subjectId: "\t@x",
      summary: "private summary",
      parameterHash: "private hash",
    },
  ]);
  expect(result.startsWith("\uFEFF")).toBe(true);
  expect(result).toContain(`"' =SUM(1,2)"`);
  expect(result).toContain(`"'\t@x"`);
  expect(result).toContain('"a""b"');
  expect(result).toContain('"denied",0,');
  expect(result).not.toContain("private");
  expect(receiptCsv([artifact])).not.toContain(artifact.title);
});

it("only accepts operation receipts scoped to the selected run and session", () => {
  const filters = { ...blankFilters, sessionId: row.sessionId, runId: "r/1" };
  const item = { ...artifact, runId: "r/1" };
  expect(logPath(filters, true)).toBe(
    "/v1/artifacts?kind=operation_receipt&limit=100&sessionId=a+%26+b&runId=r%2F1"
  );
  expect(operationRecords({ artifacts: [item] }, filters)).toEqual([item]);
  for (const invalid of [
    { kind: "report" },
    { artifactId: "../other" },
    { runId: "other" },
    { sessionId: "other" },
  ]) {
    expect(() =>
      operationRecords({ artifacts: [{ ...item, ...invalid }] }, filters)
    ).toThrow();
  }
});

it("distinguishes queue verification from file deletion, unknown action outcomes and stale receipt content", () => {
  const content = JSON.stringify({
    status: "unverified",
    verified: false,
    queueVerified: true,
    filesVerified: false,
    secret: "private",
  });
  const result = receiptFields({ artifact, content }, artifact);
  expect(result).toMatchObject({
    status: "unverified",
    verified: false,
    queueVerified: true,
    filesVerified: false,
  });
  expect(JSON.stringify(result)).not.toContain("private");
  expect(
    receiptFields(
      {
        artifact,
        content: JSON.stringify({
          action: { status: "failed", outcomeUncertain: true },
          approval: { approved: true },
          verification: { status: "unavailable" },
        }),
      },
      artifact
    )
  ).toMatchObject({
    status: "unknown",
    approved: true,
    verification: "unavailable",
  });
  expect(() =>
    receiptFields(
      { artifact: { ...artifact, updatedAt: "different" }, content },
      artifact
    )
  ).toThrow();
  expect(() =>
    receiptFields(
      { artifact: { ...artifact, artifactId: "wrong" }, content },
      artifact
    )
  ).toThrow();
});
