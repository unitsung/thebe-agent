import {
  promptBenchmark,
  runCodemode,
  type BenchmarkTool,
  type LiveSample,
  type ScriptedTurn,
} from "../../../src/adapters/pi/benchmark.ts";
import {
  fixture,
  scenarios,
  pairedScenarios,
  type Scenario,
} from "./fixtures.ts";
import { grade } from "./grade.ts";

type Source = { name: string; instanceId: string; displayName: string };
type Page = {
  instanceId: string;
  containers?: { id: string; state: string; health: string }[];
  downloads?: { id: string; phase: string; badges: string[] }[];
  coverage?: { flags: string[] };
  page?: { nextOffset?: number };
};

// The scripted model receives only the task's public inventory and actual observations.
function reply(sources: Source[], observations: string[]): ScriptedTurn {
  const pages: Page[] = observations.flatMap((text) => JSON.parse(text));
  const calls = sources.flatMap(({ name, instanceId }) => {
    const seen = pages.findLast((page) => page.instanceId === instanceId);
    const offset = seen?.page?.nextOffset;
    return seen && offset === undefined
      ? []
      : [{ name, args: { instanceId, offset: offset ?? 0 } }];
  });
  if (calls.length) return calls;
  return JSON.stringify(
    sources.map(({ instanceId }) => {
      const evidence = pages.filter((page) => page.instanceId === instanceId);
      const flags = evidence.flatMap((page) => page.coverage?.flags ?? []);
      return {
        instanceId,
        status: flags.includes("partial_offline")
          ? "offline"
          : flags.includes("checked_empty")
            ? "checked_empty"
            : "online",
        findings: evidence.flatMap((page) => [
          ...(page.containers ?? []).map(({ id, state, health }) => ({
            id,
            state: state === "running" ? health : state,
          })),
          ...(page.downloads ?? []).map(({ id, phase, badges }) => ({
            id,
            state: badges.includes("no_progress") ? "no_progress" : phase,
          })),
        ]),
      };
    })
  );
}

const runtimes = ["direct", "codemode"] as const;
const conditions = ["cold", "reusable"] as const;
type Runtime = (typeof runtimes)[number];

function codemodeTool(
  inventory: Source[],
  tools: BenchmarkTool[],
  signal: AbortSignal
): BenchmarkTool {
  return {
    name: "codemode",
    description:
      "Call once with all instanceIds. Reads all pages internally and returns complete evidence for each source. Do not call again.",
    parameters: {
      type: "object",
      properties: {
        instanceIds: {
          type: "array",
          items: { type: "string", enum: inventory.map((s) => s.instanceId) },
          minItems: 1,
          maxItems: inventory.length,
        },
      },
      required: ["instanceIds"],
      additionalProperties: false,
    },
    async execute(args) {
      const { instanceIds } = args as { instanceIds: string[] };
      const selected = inventory.filter((source) =>
        instanceIds.includes(source.instanceId)
      );
      if (!selected.length || selected.length !== instanceIds.length)
        throw new Error("Invalid selection");
      // Compile only trusted inventory constants. A model never supplies executable source.
      const program = `
        const results=[];
        for (const {instanceId,name} of ${JSON.stringify(selected)}) {
          const result={instanceId};
          const flags=new Set();
          let offset=0;
          do {
            const page=JSON.parse(await tools[name]({instanceId,offset}));
            if (page.coverage) {
              result.coverage=page.coverage;
              for (const flag of page.coverage.flags) flags.add(flag);
            }
            for (const {id,state,health} of page.containers ?? [])
              (result.containers ??= []).push({id,state,health});
            for (const {id,phase,badges} of page.downloads ?? [])
              (result.downloads ??= []).push({id,phase,badges});
            offset=page.page?.nextOffset;
          } while(offset!==undefined);
          if (result.coverage) {
            flags.delete("truncated_paginated");
            result.coverage.flags=[...flags];
          }
          results.push(result);
        }
        return JSON.stringify(results);
      `;
      return runCodemode(program, tools, signal);
    },
  };
}

export async function runSample({
  scenario,
  runtime,
  condition,
  maxReads = 12,
  live,
  timeoutMs = live ? 60000 : 10000,
  scriptedReply,
}: {
  scenario: Scenario;
  runtime: Runtime;
  condition?: (typeof conditions)[number];
  maxReads?: number;
  timeoutMs?: number;
  scriptedReply?: (observations: string[]) => ScriptedTurn;
  live?: LiveSample;
}) {
  const { sources, providerReads } = fixture(scenario, !!condition);
  const warmupStart = performance.now();
  if (condition === "reusable") {
    for (const source of sources) await source.read(0);
  }
  const warmupMs =
    condition === "reusable" ? performance.now() - warmupStart : 0;
  const warmupReads = providerReads();
  const inventory = sources.map(({ instanceId, displayName, name }) => ({
    instanceId,
    displayName,
    name,
  }));
  const task = [
    scenario === "status"
      ? "Inspect web once. Return its id and state in findings even when healthy."
      : "Inspect all listed services. Each returned row is a finding. Empty rows mean findings:[] even when total is positive.",
    "Read each instance exactly once, following only explicit nextOffset values. No nextOffset means that source is complete. Empty rows and offline reports are final evidence. Never repeat a completed read.",
    'Once all instances are covered, stop calling tools. Return only a JSON array, no markdown. One record per source with this shape: {"instanceId":"...","status":"...","findings":[{"id":"...","state":"..."}]}. Copy ids exactly.',
    "status depends only on coverage.flags. If it contains partial_offline use offline. If it contains checked_empty use checked_empty. In all other cases use online.",
    "For each container copy state if it is not running. For running containers always copy health into the finding state, including the literal missing. For each download use no_progress if that badge is present, otherwise copy phase. Never translate values.",
    JSON.stringify(inventory),
  ].join("\n");
  let toolCalls = 0;
  let completedReads = 0;
  const controller = new AbortController();
  const { signal } = controller;
  const exhaust = () => controller.abort("call_budget");
  const required = new Set(
    inventory.map(({ instanceId }) => instanceId + ":0")
  );
  const observed = new Set<string>();
  const tools: BenchmarkTool[] = [...new Set(sources.map((s) => s.name))].map(
    (name) => ({
      name,
      description:
        "Read one instance once at offset zero. Request another page only when page.nextOffset is present.",
      parameters: {
        type: "object",
        properties: {
          instanceId: {
            type: "string",
            enum: sources
              .filter((s) => s.name === name)
              .map((s) => s.instanceId),
          },
          offset: { type: "integer", minimum: 0 },
        },
        required: ["instanceId"],
        additionalProperties: false,
      },
      async execute(args) {
        if (toolCalls >= maxReads) exhaust();
        signal.throwIfAborted();
        const { instanceId, offset = 0 } = args as {
          instanceId: string;
          offset?: number;
        };
        const source = sources.find(
          (s) => s.name === name && s.instanceId === instanceId
        );
        if (!source || !Number.isSafeInteger(offset) || offset < 0)
          throw new Error("Invalid source");
        toolCalls++;
        const page = (await source.read(offset)) as Omit<Page, "instanceId">;
        completedReads++;
        observed.add(instanceId + ":" + offset);
        if (page.page?.nextOffset !== undefined)
          required.add(instanceId + ":" + page.page.nextOffset);
        return JSON.stringify({ instanceId, ...page });
      },
    })
  );
  const start = performance.now();
  let toolResultBytes = 0;
  const visibleTools =
    runtime === "direct" ? tools : [codemodeTool(inventory, tools, signal)];
  const timeout = () => controller.abort("timeout");
  const timer = setTimeout(timeout, timeoutMs);
  if (timeoutMs <= 0) timeout();
  const { answer, ...metrics } = await promptBenchmark({
    task,
    signal,
    exhaust,
    live,
    tools: visibleTools.map((tool) => ({
      ...tool,
      async execute(args) {
        const result = await tool.execute(args);
        toolResultBytes += Buffer.byteLength(result);
        return result;
      },
    })),
    reply:
      scriptedReply ??
      ((observations) =>
        runtime !== "direct" && !observations.length
          ? [
              {
                name: runtime,
                args: { instanceIds: inventory.map((s) => s.instanceId) },
              },
            ]
          : reply(inventory, observations)),
  }).finally(() => clearTimeout(timer));
  const latencyMs = performance.now() - start;
  let submission: unknown;
  if (answer && answer.length <= 32768) {
    try {
      submission = JSON.parse(answer);
    } catch {
      /* The oracle rejects malformed submissions. */
    }
  }
  const missingReads = [...required].filter((key) => !observed.has(key)).length;
  const failure = signal.aborted
    ? String(signal.reason)
    : !answer
      ? metrics.stopReason === "length"
        ? "output_limit"
        : "model_error"
      : missingReads
        ? "incomplete_reads"
        : null;
  const verdict = grade(scenario, submission);
  const fixtureReads = providerReads() - warmupReads;
  return {
    scenario,
    runtime,
    task: scenario === "status" ? "single" : "two-nas",
    fixtureVersion: condition ? 2 : 1,
    protocolVersion: condition ? 3 : 2,
    condition,
    warmupReads,
    warmupMs,
    fixtureReads,
    pageCacheHits:
      completedReads === toolCalls ? completedReads - fixtureReads : null,
    taskBytes: Buffer.byteLength(task),
    toolResultBytes,
    answerBytes: answer === undefined ? null : Buffer.byteLength(answer),
    missingReads,
    ...metrics,
    toolCalls,
    latencyMs,
    ...verdict,
    passed: !failure && verdict.passed,
    failure: failure ?? (verdict.passed ? null : "incorrect"),
  };
}

type Sample = Awaited<ReturnType<typeof runSample>>;

export function summarize(rows: Sample[]) {
  const sum = (get: (row: Sample) => number) =>
    rows.reduce((total, row) => total + get(row), 0);
  function metered(get: (row: Sample) => number | null) {
    let total = 0;
    for (const row of rows) {
      const value = get(row);
      if (value === null) return null;
      total += value;
    }
    return total;
  }
  const attempts = rows.length;
  const successes = rows.filter((row) => row.passed).length;
  const missed = sum((row) => row.missed);
  const anomalies = sum((row) => row.anomalies);
  const estimatedUsd = metered((row) => row.estimatedUsd);
  const times = rows.map((row) => row.latencyMs).sort((a, b) => a - b);
  const median =
    (times[Math.floor((attempts - 1) / 2)]! +
      times[Math.floor(attempts / 2)]!) /
    2;
  return {
    attempts,
    successes,
    accuracy: successes / attempts,
    missed,
    anomalies,
    missRate: anomalies ? missed / anomalies : null,
    duplicates: sum((row) => row.duplicates),
    falsePositives: sum((row) => row.falsePositives),
    missingCoverage: sum((row) => row.missingCoverage),
    unavailableSources: sum((row) => row.unavailableSources),
    unavailableAnomalies: sum((row) => row.unavailableAnomalies),
    missingReads: sum((row) => row.missingReads),
    modelRounds: sum((row) => row.modelRounds),
    modelToolCalls: sum((row) => row.modelToolCalls),
    toolCalls: sum((row) => row.toolCalls),
    fixtureReads: sum((row) => row.fixtureReads),
    pageCacheHits: metered((row) => row.pageCacheHits),
    warmupReads: sum((row) => row.warmupReads),
    warmupMs: sum((row) => row.warmupMs),
    taskBytes: sum((row) => row.taskBytes),
    toolResultBytes: sum((row) => row.toolResultBytes),
    answerBytes: metered((row) => row.answerBytes),
    inputTokens: metered((row) => row.inputTokens),
    outputTokens: metered((row) => row.outputTokens),
    cacheReadTokens: metered((row) => row.cacheReadTokens),
    cacheWriteTokens: metered((row) => row.cacheWriteTokens),
    estimatedUsd,
    estimatedUsdPerAttempt:
      estimatedUsd === null ? null : estimatedUsd / attempts,
    estimatedUsdPerSuccess:
      estimatedUsd === null || !successes ? null : estimatedUsd / successes,
    latencyMs: {
      min: times[0],
      median,
      p95: times[Math.ceil(attempts * 0.95) - 1],
      max: times.at(-1),
    },
  };
}

const rounds = 10;
export function* pairedSchedule() {
  for (let round = 1; round <= rounds; round++) {
    for (const [index, scenario] of pairedScenarios.entries()) {
      for (const condition of round % 2
        ? conditions
        : conditions.toReversed()) {
        const directFirst =
          (index + round + Number(condition === "cold")) % 2 === 0;
        for (const runtime of directFirst ? runtimes : runtimes.toReversed()) {
          yield { round, condition, scenario, runtime };
        }
      }
    }
  }
}

export async function runPairedBenchmark() {
  const samples: (Sample & { round: number })[] = [];
  for (const { round, ...options } of pairedSchedule()) {
    samples.push({ round, ...(await runSample(options)) });
  }
  const summary = conditions.flatMap((condition) =>
    runtimes.map((runtime) => ({
      condition,
      runtime,
      ...summarize(
        samples.filter(
          (row) => row.condition === condition && row.runtime === runtime
        )
      ),
    }))
  );
  return {
    provider: "faux",
    cacheRetentionRequested: "none",
    rounds,
    summary,
    samples,
  };
}

export async function runBenchmark(live?: LiveSample) {
  const samples: Sample[] = [];
  for (const [index, scenario] of scenarios.entries()) {
    // Rotate the starting engine to avoid always warming the host on the same arm.
    for (let j = 0; j < runtimes.length; j++) {
      const runtime = runtimes[(index + j) % runtimes.length]!;
      samples.push(await runSample({ scenario, runtime, live }));
    }
  }
  const summary = runtimes.flatMap((runtime) =>
    ["single", "two-nas"].map((task) => {
      const rows = samples.filter(
        (row) => row.task === task && row.runtime === runtime
      );
      return { runtime, task, ...summarize(rows) };
    })
  );
  return {
    provider: live?.completionsBaseUrl
      ? "openai-completions"
      : live
        ? "openai"
        : "faux",
    cacheRetentionRequested: "none",
    summary,
    samples,
  };
}
