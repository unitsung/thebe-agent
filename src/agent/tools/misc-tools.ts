import type { createPolicyEngine } from "../security/policy-engine.ts";
import {
  type ContainerInfoProvider,
  ProviderError,
  CONTAINER_FILTERS,
  CONTAINER_TOOL_DESCRIPTIONS,
  CONTAINER_TOOL_NAMES,
  CONTAINER_TOOL_SCHEMAS,
} from "../capabilities/containers.ts";
import type {
  CustomToolDefinition,
  NormalizedEvent,
} from "../runtime/interface.ts";
import {
  asObject,
  createToolLayer,
  skippedResearch,
  type ResearchBudget,
  textResult,
} from "./tool-support.ts";
import {
  containerPage,
  inspectContainers,
} from "../capabilities/inspections/containers.ts";
import { inspectionQuery } from "../capabilities/inspections/page.ts";
import type { InspectionTurn } from "../capabilities/inspections/turn.ts";
import type { CreateThebeAgentOptions } from "../interface.ts";
import type { ListingPublisher } from "../capabilities/inspections/listing-cards.ts";
import {
  CORE_EVENT_TOOLS,
  DIAGNOSE_FROM_EVENTS_TOOL,
  LIST_CORE_EVENTS_TOOL,
} from "../extensions/mcp.ts";
import {
  WEB_SEARCH_DESCRIPTION,
  WEB_SEARCH_SCHEMA,
  type WebSearchProvider,
} from "../capabilities/misc.ts";

// --- container-tools.ts ---

type Policy = ReturnType<typeof createPolicyEngine>;

export function createContainerTools(
  provider: ContainerInfoProvider,
  options: {
    policy: Policy;
    callerId: string;
    modelResultLimit?: number;
    listing?: ListingPublisher;
    inspectByDefault?: () => boolean;
    turn?: () => InspectionTurn | undefined;
    containerBinding?: CreateThebeAgentOptions["containerBinding"];
  }
): CustomToolDefinition[] {
  const layer = createToolLayer(provider);

  const run =
    (name: (typeof CONTAINER_TOOL_NAMES)[number]) =>
    async (toolCallId: string, params: unknown, signal?: AbortSignal) => {
      const args = asObject(params);
      const decision = options.policy.allow(name, options.callerId);
      if (!decision.ok) {
        throw new Error(decision.reason);
      }
      const publish = options.listing?.(toolCallId);
      if (
        name === "container_list" &&
        (publish ||
          options.inspectByDefault?.() ||
          ["view", "filter", "limit", "offset", "refresh"].some(
            (key) => args[key] !== undefined
          ))
      ) {
        const query = inspectionQuery(args, CONTAINER_FILTERS);
        const turn = options.turn?.();
        if (args.refresh === true) turn?.clear();
        const binding = options.containerBinding?.();
        const load = async () => {
          const containers = await provider
            .listContainers({ inspection: true })
            .catch((error) => {
              if (
                error instanceof ProviderError &&
                error.code === "UNREACHABLE"
              )
                throw new ProviderError(
                  error.code,
                  "UNREACHABLE: container source unavailable. Health and counts unknown.",
                  error
                );
              throw error;
            });
          const source = inspectContainers(containers, query.filter);
          const model = containerPage(source, query, options.modelResultLimit);
          if (!signal?.aborted)
            publish?.({ toolName: name, inspection: source });
          return { value: model, reusable: () => !signal?.aborted };
        };
        if (!turn || (options.containerBinding && !binding))
          return textResult((await load()).value);
        return textResult(
          await turn.read(JSON.stringify([name, binding, query]), load)
        );
      }
      return textResult(await layer.invoke(name, args));
    };

  return [
    {
      name: "container_list",
      label: "List containers",
      description: CONTAINER_TOOL_DESCRIPTIONS["container_list"],
      parameters: CONTAINER_TOOL_SCHEMAS["container_list"],
      execute: run("container_list"),
    },
    {
      name: "container_inspect",
      label: "Inspect container",
      description: CONTAINER_TOOL_DESCRIPTIONS["container_inspect"],
      parameters: CONTAINER_TOOL_SCHEMAS["container_inspect"],
      execute: run("container_inspect"),
    },
    {
      name: "container_logs",
      label: "Container logs",
      description: CONTAINER_TOOL_DESCRIPTIONS["container_logs"],
      parameters: CONTAINER_TOOL_SCHEMAS["container_logs"],
      execute: run("container_logs"),
    },
    {
      name: "container_status_summary",
      label: "Container status summary",
      description: CONTAINER_TOOL_DESCRIPTIONS["container_status_summary"],
      parameters: CONTAINER_TOOL_SCHEMAS["container_status_summary"],
      execute: run("container_status_summary"),
    },
  ];
}

// --- core-event-tools.ts ---

export function createCoreEventTools(
  read: (sessionId?: string) => readonly NormalizedEvent[]
): CustomToolDefinition[] {
  return Object.entries(CORE_EVENT_TOOLS).map(([name, metadata]) => ({
    name,
    label: name,
    description: metadata.description,
    parameters: metadata.schema,
    async execute(_id, input) {
      const params =
        input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      const events = read(
        typeof params.sessionId === "string" ? params.sessionId : undefined
      );
      let value: unknown;
      if (name === LIST_CORE_EVENTS_TOOL) {
        const limit =
          typeof params.limit === "number" && Number.isFinite(params.limit)
            ? Math.min(500, Math.max(1, Math.floor(params.limit)))
            : 50;
        value = events.slice(-limit);
      } else if (name === DIAGNOSE_FROM_EVENTS_TOOL) {
        const errors = events.filter(
          (event) => event.type === "error" || event.type === "interrupted"
        );
        value = {
          category: params.category ?? "all",
          totalEvents: events.length,
          errors: errors.length,
          lastError: errors.at(-1) ?? null,
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(value) }],
        details: {},
      };
    },
  }));
}

// --- web-search-tools.ts ---

export function createWebSearchTools(
  provider: WebSearchProvider,
  policy: ReturnType<typeof createPolicyEngine>,
  callerId: string,
  budget?: ResearchBudget
): CustomToolDefinition[] {
  return [
    {
      name: "web_search",
      label: "Web search",
      description: WEB_SEARCH_DESCRIPTION,
      parameters: WEB_SEARCH_SCHEMA,
      async execute(_id, input) {
        const decision = policy.allow("web_search", callerId);
        if (!decision.ok) throw new Error(decision.reason);
        const query = (input as Record<string, unknown> | null)?.query;
        if (typeof query !== "string" || !query.trim() || query.length > 500)
          throw new Error("query must contain 1–500 characters");
        const skipped = budget?.admit("web_search", query);
        if (skipped) return skippedResearch(skipped);
        const result = await provider.search(query.trim());
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: {},
        };
      },
    },
  ];
}
