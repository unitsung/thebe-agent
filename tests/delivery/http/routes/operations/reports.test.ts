import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createThebeAgent } from "../../../../../src/agent/create.ts";
import { operationsReport } from "../../../../../src/agent/observability/report-schema.ts";
import { createThebeHttpRouter } from "../../../../../src/delivery/http/router.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

it("aggregates rotated audits across UTC days and weeks, limits comparison to elapsed time, and exports only counters", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thebe-report-"));
  const auditPath = join(dir, "audit.jsonl");
  const now = () => new Date("2026-12-30T12:00:00.000Z");
  const agent = createThebeAgent({
    now,
    auditPath,
    runtime: createFakeRuntime().runtime,
    provider: {
      listContainers: vi.fn(),
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    },
  });
  const router = createThebeHttpRouter({ agent, version: "test" });
  const request = (query = "") =>
    router.handle(
      new Request("http://localhost/v1/reports/operations" + query)
    );
  const get = async (query = "") => {
    const res = await request(query);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("private");
    return operationsReport.parse(JSON.parse(text));
  };
  function line(
    timestamp: string,
    method = "schedule.inspect",
    status = "passed",
    result = "ok",
    source?: string
  ) {
    return (
      JSON.stringify({
        id: "private-" + timestamp,
        timestamp: timestamp + "Z",
        method,
        source,
        parameterHash: "private",
        result,
        summary: JSON.stringify({
          status,
          checked: 2,
          anomalies: status === "anomaly" ? 1 : 0,
          resource: "private",
        }),
        responseBytes: 1,
        budgetConsumed: 0,
        redactionFired: false,
      }) + "\n"
    );
  }
  try {
    expect((await get()).coverage).toBe("empty");
    for (const query of [
      "?period=month",
      "?offset=53",
      "?offset=-1",
      "?offset=1.5",
      "?period=daily&period=weekly",
    ])
      expect((await request(query)).status).toBe(400);
    const duplicate = line(
      "2026-12-30T00:00:00",
      "schedule.inspect",
      "anomaly"
    );
    await writeFile(
      auditPath + ".1",
      line("2026-12-23T00:00:00") +
        line("2026-12-29T08:00:00") +
        line("2026-12-29T14:00:00") +
        duplicate
    );
    await writeFile(
      auditPath,
      duplicate +
        line("2026-12-30T12:00:00") +
        line("2026-12-30T12:00:01") +
        line("2026-12-30T08:00:00", "schedule.inspect", "offline") +
        line("2026-12-30T09:00:00", "container_restart") +
        line(
          "2026-12-30T09:00:01",
          "container_restart",
          "passed",
          "ok",
          "mcp"
        ) +
        line(
          "2026-12-30T09:00:02",
          "container_start",
          "passed",
          "error",
          "mcp"
        ) +
        line("2026-12-30T09:01:00", "container_start", "passed", "error") +
        line("2026-12-30T10:00:00", "activity.approval_denied") +
        "private-corruption\n"
    );
    const report = await get();
    expect(report).toMatchObject({
      coverage: "partial",
      skipped: 1,
      current: {
        inspections: 3,
        passed: 1,
        inconclusive: 1,
        anomalies: 1,
        checked: 6,
        repairs: 2,
        failedRepairs: 1,
        denied: 1,
      },
      previous: { inspections: 1 },
    });
    expect(report.trend.map((p) => p.inspections)).toEqual([
      0, 0, 0, 0, 0, 2, 3,
    ]);
    expect((await get("?offset=1")).current.inspections).toBe(2);
    expect(await get("?period=weekly")).toMatchObject({
      current: { start: "2026-12-28T00:00:00.000Z", inspections: 5 },
      previous: { inspections: 1 },
    });
    expect((await get("?period=weekly&offset=1")).current.inspections).toBe(1);
    expect((await get("?period=weekly&offset=52")).current.inspections).toBe(0);
  } finally {
    await agent.quiesce();
    await rm(dir, { recursive: true, force: true });
  }
});
