import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import {
  type Model,
  fauxProvider,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { z } from "zod";

export type LiveSample = {
  model: string;
  apiKey: string;
  fetch?: typeof fetch;
  /** Explicit OpenAI-compatible Chat Completions endpoint instead of the OpenAI catalog. */
  completionsBaseUrl?: string;
};
const tokenCount = z.number().int().nonnegative().optional();
const terminalEvent = z.object({
  type: z.enum(["response.completed", "response.incomplete"]),
  response: z.object({
    usage: z.object({
      input_tokens: tokenCount,
      output_tokens: tokenCount,
      input_tokens_details: z
        .object({ cached_tokens: tokenCount, cache_write_tokens: tokenCount })
        .optional(),
    }),
  }),
});

const usageChunk = z.object({
  usage: z.object({
    prompt_tokens: tokenCount,
    completion_tokens: tokenCount,
    prompt_tokens_details: z
      .object({ cached_tokens: tokenCount, cache_write_tokens: tokenCount })
      .optional(),
    prompt_cache_hit_tokens: tokenCount,
    prompt_cache_write_tokens: tokenCount,
  }),
});

function completionsModel(
  id: string,
  baseUrl: string
): Model<"openai-completions"> {
  return {
    id,
    name: id,
    baseUrl,
    api: "openai-completions",
    provider: "benchmark",
    input: ["text"],
    reasoning: false,
    contextWindow: 65536,
    maxTokens: 2048,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

export type BenchmarkTool = {
  name: string;
  parameters: object;
  description: string;
  execute: (args: unknown) => Promise<string>;
};
export type ScriptedTurn =
  | string
  | { name: string; args: Record<string, string | number | string[]> }[];

export async function runCodemode(
  program: string,
  tools: BenchmarkTool[],
  signal: AbortSignal
) {
  const sandbox = new CodemodeSandbox({
    tools,
    timeoutMs: 3000,
    memoryLimitBytes: 32 * 1024 * 1024,
  });
  try {
    const result = await sandbox.execute(program, { signal });
    if (!result.ok || typeof result.value !== "string")
      throw new Error("Code Mode execution failed");
    return result.value;
  } finally {
    await sandbox.close();
  }
}

export async function promptBenchmark(options: {
  task: string;
  tools: BenchmarkTool[];
  reply: (observations: string[]) => ScriptedTurn;
  signal: AbortSignal;
  exhaust: () => void;
  live?: LiveSample;
}) {
  const maxRounds = 8;
  const faux = options.live ? undefined : fauxProvider();
  const provider = faux?.provider ?? openaiProvider();
  const completions = options.live?.completionsBaseUrl
    ? openAICompletionsApi()
    : undefined;
  const model = options.live?.completionsBaseUrl
    ? completionsModel(options.live.model, options.live.completionsBaseUrl)
    : (faux?.getModel() ??
      provider.getModels().find((item) => item.id === options.live?.model));
  if (!model || (options.live && !options.live.apiKey.trim()))
    throw new Error("Missing benchmark key or unknown model");
  faux?.setResponses(
    Array.from({ length: maxRounds }, () => ({ messages }) => {
      const observations = messages.flatMap((message) =>
        message.role === "toolResult"
          ? message.content.flatMap((block) =>
              block.type === "text" ? [block.text] : []
            )
          : []
      );
      const reply = options.reply(observations);
      return typeof reply === "string"
        ? fauxAssistantMessage(reply)
        : fauxAssistantMessage(
            reply.map(({ name, args }) => fauxToolCall(name, args)),
            { stopReason: "toolUse" }
          );
    })
  );
  const tools: AgentTool[] = options.tools.map((tool) => ({
    ...tool,
    label: tool.name,
    async execute(_callId, args) {
      return {
        content: [{ type: "text", text: await tool.execute(args) }],
        details: {},
      };
    },
  }));
  let modelRounds = 0;
  const usage: z.infer<typeof terminalEvent>["response"]["usage"][] = [];
  const agent = new Agent({
    initialState: {
      model,
      tools,
      thinkingLevel: "off",
      systemPrompt:
        "You are a read-only NAS inspection client. Collect the requested pages, then immediately return the JSON array without markdown or commentary. Include every instance. Empty findings alone say nothing about connectivity or inventory size.",
    },
    streamFn: (model, context, params) => {
      if (modelRounds >= maxRounds) options.exhaust();
      options.signal.throwIfAborted();
      modelRounds++;
      return (completions ?? provider).streamSimple(model, context, {
        ...params,
        cacheRetention: "none",
        maxRetries: 0,
        maxTokens: 2048,
        apiKey: options.live?.apiKey,
        fetch: options.live?.fetch,
        transport: "sse",
        onProviderStreamEvent(event) {
          if (completions) {
            const parsed = usageChunk.safeParse(event);
            if (parsed.success) {
              const chunk = parsed.data.usage;
              usage.push({
                input_tokens: chunk.prompt_tokens,
                output_tokens: chunk.completion_tokens,
                input_tokens_details: {
                  cached_tokens:
                    chunk.prompt_tokens_details?.cached_tokens ??
                    chunk.prompt_cache_hit_tokens,
                  cache_write_tokens:
                    chunk.prompt_tokens_details?.cache_write_tokens ??
                    chunk.prompt_cache_write_tokens,
                },
              });
            }
            return;
          }
          const parsed = terminalEvent.safeParse(event);
          if (parsed.success) usage.push(parsed.data.response.usage);
        },
      });
    },
  });
  const abort = () => agent.abort();
  options.signal.addEventListener("abort", abort, { once: true });
  try {
    if (!options.signal.aborted) await agent.prompt(options.task);
  } finally {
    options.signal.removeEventListener("abort", abort);
  }
  const modelToolCalls = agent.state.messages.filter(
    (m) => m.role === "toolResult"
  ).length;
  const last = agent.state.messages.at(-1);
  const answer =
    last?.role === "assistant" && last.stopReason === "stop"
      ? last.content
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("")
      : undefined;
  function total(values: (number | undefined)[]) {
    if (
      !modelRounds ||
      values.length !== modelRounds ||
      values.some((v) => v === undefined)
    )
      return null;
    return values.reduce<number>((sum, v) => sum + v!, 0);
  }
  // Pi defaults absent usage fields to zero, and its faux provider estimates tokens.
  // Count a field only when the provider reported it on every request.
  const inputTokens = total(usage.map((u) => u.input_tokens));
  const outputTokens = total(usage.map((u) => u.output_tokens));
  const costs = agent.state.messages.flatMap((m) =>
    m.role === "assistant" ? [m.usage.cost.total] : []
  );
  const cost = total(costs);
  return {
    model: model.id,
    stopReason: last?.role === "assistant" ? last.stopReason : null,
    modelRounds,
    modelToolCalls,
    answer,
    inputTokens,
    outputTokens,
    cacheReadTokens: total(
      usage.map((u) => u.input_tokens_details?.cached_tokens)
    ),
    cacheWriteTokens: total(
      usage.map((u) => u.input_tokens_details?.cache_write_tokens)
    ),
    estimatedUsd:
      inputTokens !== null && outputTokens !== null && cost && cost > 0
        ? cost
        : null,
  };
}
