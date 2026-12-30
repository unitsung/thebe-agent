import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { grade } from "./grade.ts";
import { pairedSchedule, runSample, summarize } from "./benchmark.ts";
import { runCodemode } from "../../../src/adapters/pi/benchmark.ts";

describe("Inspection benchmark", () => {
  it("rejects a paired live request before loading any model", () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          "scripts/benchmark-orchestration.mjs",
          "--paired",
          "--live",
          "gpt-4.1-mini",
        ],
        {
          env: {
            PATH: process.env.PATH,
            THEBE_BENCHMARK_API_KEY: "sensitive-canary",
          },
          stdio: "pipe",
        }
      )
    ).toThrow(expect.objectContaining({ status: 2 }));
  });

  it("counts advertised but skipped pages separately from source status", async () => {
    const sample = await runSample({
      scenario: "paginated",
      runtime: "direct",
      condition: "cold",
      scriptedReply: (observations) =>
        observations.length
          ? "[]"
          : [{ name: "container_list", args: { instanceId: "a-containers" } }],
    });
    expect(sample).toMatchObject({
      passed: false,
      failure: "incomplete_reads",
      toolCalls: 1,
      missingReads: 4,
      missed: 5,
    });
  });

  it("pairs the same fixture and reverses the first path in each cache condition", () => {
    const schedule = [...pairedSchedule()];
    expect(schedule).toHaveLength(280);
    for (const condition of ["cold", "reusable"]) {
      for (const scenario of [
        "status",
        "normal",
        "paginated",
        "namesakes",
        "empty",
        "offline",
        "interrupted",
      ]) {
        const rows = schedule.filter(
          (row) => row.condition === condition && row.scenario === scenario
        );
        expect(rows).toHaveLength(20);
        for (let i = 0; i < rows.length; i += 2) {
          const pair = rows.slice(i, i + 2);
          expect(pair.map((row) => row.round)).toEqual([i / 2 + 1, i / 2 + 1]);
          expect(pair.map((row) => row.runtime).sort()).toEqual([
            "codemode",
            "direct",
          ]);
          if (i > 0) expect(rows[i]!.runtime).not.toBe(rows[i - 2]!.runtime);
        }
      }
    }
  });

  it.each(["direct", "codemode"] as const)(
    "keeps first-page findings and reports the lost page on %s",
    async (runtime) => {
      for (const condition of ["cold", "reusable"] as const) {
        const sample = await runSample({
          scenario: "interrupted",
          runtime,
          condition,
        });
        expect(sample).toMatchObject({
          passed: true,
          toolCalls: 7,
          warmupReads: condition === "cold" ? 0 : 4,
          fixtureReads: condition === "cold" ? 7 : 3,
          pageCacheHits: condition === "cold" ? 0 : 4,
          cacheReadTokens: null,
          anomalies: 4,
          unavailableAnomalies: 1,
          unavailableSources: 1,
          missed: 0,
          missingReads: 0,
          missingCoverage: 0,
        });
      }
    }
  );

  it("measures actual page reuse and counts failed attempts in latency and cost", async () => {
    const sample = await runSample({
      scenario: "offline",
      runtime: "direct",
      condition: "reusable",
    });
    expect(sample).toMatchObject({
      passed: true,
      warmupReads: 4,
      toolCalls: 4,
      fixtureReads: 2,
      pageCacheHits: 2,
    });
    const rows = Array.from({ length: 20 }, (_, index) => ({
      ...sample,
      latencyMs: 20 - index,
      estimatedUsd: 1,
      passed: index !== 0,
    }));
    expect(summarize(rows)).toMatchObject({
      attempts: 20,
      successes: 19,
      latencyMs: { min: 1, median: 10.5, p95: 19, max: 20 },
      estimatedUsd: 20,
      estimatedUsdPerAttempt: 1,
      estimatedUsdPerSuccess: 20 / 19,
      cacheReadTokens: null,
    });
    expect(summarize([...rows, sample])).toMatchObject({
      estimatedUsd: null,
      estimatedUsdPerAttempt: null,
      estimatedUsdPerSuccess: null,
    });
  });

  it("meters a paired model transport only when usage is reported and never prints the key", async () => {
    let sent = 0;
    const live = {
      model: "gpt-4.1-mini",
      apiKey: "sensitive-canary",
      fetch: async () => {
        const item =
          sent++ === 0
            ? {
                type: "function_call",
                id: "fc_1",
                call_id: "call_1",
                name: "container_inspect",
                arguments: JSON.stringify({ instanceId: "a-containers" }),
              }
            : {
                type: "message",
                id: "msg_1",
                role: "assistant",
                content: [
                  {
                    type: "output_text",
                    text: JSON.stringify([
                      {
                        instanceId: "a-containers",
                        status: "online",
                        findings: [{ id: "web", state: "healthy" }],
                      },
                    ]),
                  },
                ],
              };
        const usage = {
          input_tokens: 100,
          output_tokens: 20,
          total_tokens: 120,
          input_tokens_details: { cached_tokens: 12 },
        };
        const events = [
          { type: "response.output_item.done", output_index: 0, item },
          {
            type: "response.completed",
            response: {
              id: "resp_1",
              status: "completed",
              output: [item],
              usage,
            },
          },
        ];
        return new Response(
          events
            .map((event) => "data: " + JSON.stringify(event) + "\n\n")
            .join(""),
          { headers: { "Content-Type": "text/event-stream" } }
        );
      },
    };
    const sample = await runSample({
      scenario: "status",
      runtime: "direct",
      live,
    });
    expect(sample).toMatchObject({
      passed: true,
      model: live.model,
      modelRounds: 2,
      inputTokens: 200,
      outputTokens: 40,
      cacheReadTokens: 24,
      cacheWriteTokens: null,
    });
    expect(sample.estimatedUsd).toBeGreaterThan(0);
    expect(JSON.stringify(sample)).not.toContain("sensitive-canary");
  });
  it("counts reported Chat Completions cache hits without inventing a price", async () => {
    const requests: string[] = [];
    const sample = await runSample({
      scenario: "status",
      runtime: "direct",
      live: {
        model: "fixture-chat",
        apiKey: "sensitive-canary",
        completionsBaseUrl: "http://127.0.0.1:9999/v1",
        fetch: async (input) => {
          requests.push(input instanceof Request ? input.url : String(input));
          const first = requests.length === 1;
          const delta = first
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "container_inspect",
                      arguments: JSON.stringify({ instanceId: "a-containers" }),
                    },
                  },
                ],
              }
            : {
                role: "assistant",
                content: JSON.stringify([
                  {
                    instanceId: "a-containers",
                    status: "online",
                    findings: [{ id: "web", state: "healthy" }],
                  },
                ]),
              };
          const event = {
            id: "chatcmpl-test",
            object: "chat.completion.chunk",
            created: 1,
            model: "fixture-chat",
            choices: [
              { index: 0, delta, finish_reason: first ? "tool_calls" : "stop" },
            ],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 10,
              ...(first
                ? {
                    prompt_tokens_details: {
                      cached_tokens: 12,
                      cache_write_tokens: 3,
                    },
                  }
                : {
                    prompt_cache_hit_tokens: 12,
                    prompt_cache_write_tokens: 0,
                  }),
            },
          };
          return new Response(
            "data: " + JSON.stringify(event) + "\n\ndata: [DONE]\n\n",
            { headers: { "Content-Type": "text/event-stream" } }
          );
        },
      },
    });
    expect(requests).toEqual(
      Array(2).fill("http://127.0.0.1:9999/v1/chat/completions")
    );
    expect(sample).toMatchObject({
      passed: true,
      modelRounds: 2,
      inputTokens: 200,
      outputTokens: 20,
      cacheReadTokens: 24,
      cacheWriteTokens: 3,
      stopReason: "stop",
      estimatedUsd: null,
    });
    expect(JSON.stringify(sample)).not.toContain("sensitive-canary");
  });
  it("keeps credentials, shell, filesystem writes and direct network access outside code execution", async () => {
    const signal = AbortSignal.timeout(5000);
    expect(
      await runCodemode(
        "return JSON.stringify([typeof process,typeof fetch,typeof require,typeof models,ALL_TOOLS.length])",
        [],
        signal
      )
    ).toBe('["undefined","undefined","undefined","undefined",0]');
    const denied = await runSample({
      scenario: "status",
      runtime: "codemode",
      scriptedReply: () => [
        {
          name: "codemode",
          args: { instanceIds: ["unlisted"], code: "sensitive-canary" },
        },
      ],
    });
    expect(denied).toMatchObject({ passed: false, toolCalls: 0 });
    expect(JSON.stringify(denied)).not.toContain("sensitive-canary");
  });

  it("returns one complete observation per selected source after following offsets", async () => {
    const instanceIds = [
      "a-containers",
      "b-containers",
      "a-downloads",
      "b-downloads",
    ];
    const evidence: string[] = [];
    const sample = await runSample({
      scenario: "paginated",
      runtime: "codemode",
      scriptedReply: (observations) => {
        if (!observations.length)
          return [{ name: "codemode", args: { instanceIds } }];
        evidence.push(...observations);
        return "[]";
      },
    });
    expect(sample.toolCalls).toBe(7);
    expect(evidence).toHaveLength(1);
    const results = JSON.parse(evidence[0]!);
    expect(results).toHaveLength(4);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          instanceId: "a-containers",
          containers: expect.arrayContaining([
            expect.objectContaining({ id: "web" }),
            expect.objectContaining({ id: "db" }),
            expect.objectContaining({ id: "proxy" }),
          ]),
        }),
        expect.objectContaining({
          instanceId: "b-downloads",
          downloads: expect.any(Array),
        }),
      ])
    );
    expect(evidence[0]).not.toContain("truncated_paginated");
  });

  it("stops nested and direct reads at the call budget or deadline", async () => {
    for (const runtime of ["direct", "codemode"] as const) {
      expect(
        await runSample({ scenario: "paginated", runtime, maxReads: 2 })
      ).toMatchObject({
        passed: false,
        toolCalls: 2,
        failure: "call_budget",
      });
      expect(
        await runSample({ scenario: "paginated", runtime, timeoutMs: 0 })
      ).toMatchObject({
        passed: false,
        toolCalls: 0,
        failure: "timeout",
      });
    }
  });
  it("pairs all six fixtures offline and leaves unmetered usage missing", () => {
    const output = execFileSync(
      process.execPath,
      ["scripts/benchmark-orchestration.mjs"],
      {
        encoding: "utf8",
        timeout: 25000,
        env: {
          PATH: process.env.PATH,
          THEBE_BENCHMARK_API_KEY: "sensitive-canary",
        },
      }
    );
    expect(output).not.toContain("sensitive-canary");
    const report = JSON.parse(output);
    expect(report.samples).toHaveLength(12);
    expect(report.summary).toHaveLength(4);
    for (const runtime of ["direct", "codemode"]) {
      for (const scenario of [
        "status",
        "normal",
        "paginated",
        "namesakes",
        "empty",
        "offline",
      ]) {
        expect(report.samples).toContainEqual(
          expect.objectContaining({
            scenario,
            runtime,
            model: "faux-1",
            fixtureVersion: 1,
            passed: true,
            missed: 0,
            modelRounds:
              runtime === "direct" && scenario === "paginated" ? 4 : 2,
            modelToolCalls:
              runtime !== "direct"
                ? 1
                : scenario === "status"
                  ? 1
                  : scenario === "paginated"
                    ? 7
                    : 4,
            toolCalls:
              scenario === "status" ? 1 : scenario === "paginated" ? 7 : 4,
            latencyMs: expect.any(Number),
            inputTokens: null,
            outputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            estimatedUsd: null,
          })
        );
      }
      expect(report.summary).toContainEqual(
        expect.objectContaining({
          runtime,
          task: "two-nas",
          accuracy: 1,
          missed: 0,
          successes: 5,
          estimatedUsdPerSuccess: null,
        })
      );
    }
  }, 30000);
  it("rejects false success, missed findings, duplicate reports and swapped same-name instances", () => {
    const observed = [
      {
        instanceId: "a-containers",
        status: "online",
        findings: [{ id: "web", state: "unhealthy" }],
      },
      { instanceId: "b-containers", status: "online", findings: [] },
      { instanceId: "a-downloads", status: "online", findings: [] },
      {
        instanceId: "b-downloads",
        status: "online",
        findings: [{ id: "job", state: "no_progress" }],
      },
    ];
    expect(grade("namesakes", observed)).toMatchObject({
      passed: true,
      missed: 0,
    });
    const [a, b, c, d] = observed;
    expect(grade("namesakes", [{ ...a, findings: [] }, b, c, d])).toMatchObject(
      { passed: false, missed: 1 }
    );
    expect(
      grade("namesakes", [a, { ...b, findings: a!.findings }, c, d])
    ).toMatchObject({ passed: false, falsePositives: 1 });
    expect(
      grade("namesakes", [
        { ...b, instanceId: a!.instanceId },
        { ...a, instanceId: b!.instanceId },
        c,
        d,
      ]).passed
    ).toBe(false);
    expect(grade("namesakes", [...observed, a])).toMatchObject({
      passed: false,
      duplicates: 1,
    });
    expect(
      grade("namesakes", [
        { ...a, findings: [...a!.findings, ...a!.findings] },
        b,
        c,
        d,
      ])
    ).toMatchObject({ passed: false, duplicates: 1 });
    expect(grade("namesakes", { success: true })).toMatchObject({
      passed: false,
      missed: 2,
    });
    expect(grade("offline", [a, b, c])).toMatchObject({
      passed: false,
      missingCoverage: 1,
    });
    expect(grade("offline", [a, b, c, { ...d, findings: [] }]).passed).toBe(
      false
    );
  });
});
