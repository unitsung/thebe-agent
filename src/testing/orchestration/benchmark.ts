import {
  promptBenchmark,
  runCodemode,
  type BenchmarkTool,
  type LiveSample,
  type ScriptedTurn,
} from "../../adapters/pi/benchmark.ts";
import { runPtc } from "./ptc.ts";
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

export const runtimes = ["direct", "codemode", "dsh-ptc"] as const;
type Runtime = (typeof runtimes)[number];

function batchTool(
  runtime: Exclude<Runtime, "direct">,
  inventory: Source[],
  tools: BenchmarkTool[],
  signal: AbortSignal
): BenchmarkTool {
  return {
    name: runtime,
    description:
      "Run a read-only program to collect status evidence from all pages of the selected sources.",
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
        const pages=[];
        for (const {instanceId,name} of ${JSON.stringify(selected)}) {
          let offset=0;
          do {
            const page=JSON.parse(await tools[name]({instanceId,offset}));
            pages.push({
              instanceId,coverage:page.coverage,
              containers:page.containers?.map(({id,state,health})=>({id,state,health})),
              downloads:page.downloads?.map(({id,phase,badges})=>({id,phase,badges})),
            });
            offset=page.page?.nextOffset;
          } while(offset!==undefined);
        }
        return JSON.stringify(pages);
      `;
      return runtime === "codemode"
        ? runCodemode(program, tools, signal)
        : runPtc(program, tools, signal);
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
      ? "Inspect container web and report its state."
      : "Inspect all listed services. Follow page.nextOffset until exhausted. Report only anomalies.",
    "Return only a JSON array with one {instanceId, status, findings:[{id,state}]} per source.",
    "Use offline for partial_offline, checked_empty for checked_empty, otherwise online.",
    "Use container health when running, otherwise its state. Use download phase or no_progress when indicated by badges.",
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
        "Read a page of inspection evidence from the specified instance. The initial offset is zero.",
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
      runtime === "direct"
        ? tools
        : [batchTool(runtime, inventory, tools, signal)],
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
      ? "model_error"
      : [...required].some((key) => !observed.has(key))
        ? "incomplete_reads"
        : null;
  const verdict = grade(scenario, failure ? null : submission);
  return {
    scenario,
    runtime,
    task: scenario === "status" ? "single" : "two-nas",
    fixtureVersion: 1,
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
    provider: live ? "openai" : "faux",
    cacheRetentionRequested: "none",
    summary,
    samples,
  };
}
