import {
  promptBenchmark,
  runCodemode,
  type BenchmarkTool,
  type LiveSample,
  type ScriptedTurn,
} from "../../../src/adapters/pi/benchmark.ts";
import { fixture, scenarios, type Scenario } from "./fixtures.ts";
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
      const flags = evidence[0]!.coverage?.flags ?? [];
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
  maxReads = 12,
  live,
  timeoutMs = live ? 60000 : 10000,
  scriptedReply,
}: {
  scenario: Scenario;
  runtime: Runtime;
  maxReads?: number;
  timeoutMs?: number;
  scriptedReply?: (observations: string[]) => ScriptedTurn;
  live?: LiveSample;
}) {
  const sources = fixture(scenario);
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
        observed.add(instanceId + ":" + offset);
        if (page.page?.nextOffset !== undefined)
          required.add(instanceId + ":" + page.page.nextOffset);
        return JSON.stringify({ instanceId, ...page });
      },
    })
  );
  const start = performance.now();
  const timeout = () => controller.abort("timeout");
  const timer = setTimeout(timeout, timeoutMs);
  if (timeoutMs <= 0) timeout();
  const { answer, ...metrics } = await promptBenchmark({
    task,
    signal,
    exhaust,
    live,
    tools:
      runtime === "direct" ? tools : [codemodeTool(inventory, tools, signal)],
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
  const failure = signal.aborted
    ? String(signal.reason)
    : !answer
      ? metrics.stopReason === "length"
        ? "output_limit"
        : "model_error"
      : [...required].some((key) => !observed.has(key))
        ? "incomplete_reads"
        : null;
  const verdict = grade(scenario, failure ? null : submission);
  return {
    scenario,
    runtime,
    task: scenario === "status" ? "single" : "two-nas",
    fixtureVersion: 1,
    protocolVersion: 2,
    ...metrics,
    toolCalls,
    latencyMs,
    ...verdict,
    failure: failure ?? (verdict.passed ? null : "incorrect"),
  };
}

export async function runBenchmark(live?: LiveSample) {
  const samples: Awaited<ReturnType<typeof runSample>>[] = [];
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
      const successes = rows.filter((row) => row.passed).length;
      const missed = rows.reduce((sum, row) => sum + row.missed, 0);
      const anomalies = rows.reduce((sum, row) => sum + row.anomalies, 0);
      const estimatedUsdPerSuccess =
        successes && rows.every((row) => row.estimatedUsd !== null)
          ? rows.reduce((sum, row) => sum + row.estimatedUsd!, 0) / successes
          : null;
      return {
        runtime,
        task,
        attempts: rows.length,
        successes,
        accuracy: successes / rows.length,
        missed,
        anomalies,
        missRate: anomalies ? missed / anomalies : null,
        estimatedUsdPerSuccess,
      };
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
