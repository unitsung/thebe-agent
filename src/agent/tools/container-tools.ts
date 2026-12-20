import type { createPolicyEngine } from "../security/policy-engine.ts";
import {
  type ContainerInfoProvider,
  type ContainerDetail,
  type ContainerSummary,
  type HostStatusSummary,
  ProviderError,
  CONTAINER_FILTERS,
  CONTAINER_TOOL_DESCRIPTIONS,
  CONTAINER_TOOL_NAMES,
  CONTAINER_TOOL_SCHEMAS,
} from "../capabilities/containers.ts";
import type { CustomToolDefinition } from "../runtime/interface.ts";
import { asObject, textResult } from "./tool-args.ts";
import {
  containerPage,
  inspectContainers,
} from "../capabilities/inspections/containers.ts";
import { inspectionQuery } from "../capabilities/inspections/page.ts";
import type { InspectionTurn } from "../capabilities/inspections/turn.ts";
import type { CreateThebeAgentOptions } from "../interface.ts";
import type { ListingPublisher } from "../capabilities/inspections/listing-cards.ts";
import { redactEnv, redactLogs } from "../security/redaction.ts";

export function createToolLayer(provider: ContainerInfoProvider) {
  return {
    async invoke(
      name: string,
      args: { id?: string; tail?: number } = {}
    ): Promise<
      ContainerSummary[] | ContainerDetail | HostStatusSummary | string
    > {
      if (name === "container_list") {
        return provider.listContainers();
      }
      if (name === "container_inspect") {
        const detail = await provider.inspectContainer(args.id ?? "");
        return {
          ...detail,
          config: {
            ...detail.config,
            env: detail.config.env ? redactEnv(detail.config.env) : undefined,
          },
        };
      }
      if (name === "container_logs") {
        const raw = await provider.getContainerLogs(args.id ?? "", args.tail);
        return redactLogs(raw, args.tail);
      }
      if (name === "container_status_summary") {
        return provider.getStatusSummary();
      }
      throw new Error(`unknown tool: ${name}`);
    },
  };
}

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
