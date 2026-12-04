import type { ThebeHttpContext } from "../context.ts";
import { json, readJson } from "../http-helpers.ts";
import { AGENT_RUNTIME_NAMES } from "../../../app/runtime-registry.ts";
import type { AgentRuntimeName } from "../../../app/runtime-registry.ts";

/** The next-start runtime preference; the active runtime changes only on restart. */
export async function handleRuntimeRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  if (context.path !== "/v1/runtime") return undefined;
  const settings = context.runtimeSettings;
  if (!settings) {
    return json(
      { ok: false, error: "runtime settings unavailable", code: "unavailable" },
      503
    );
  }
  if (context.request.method === "GET") {
    return json(settings.get());
  }
  if (context.request.method !== "PATCH") return undefined;

  const body = await readJson(context.request);
  const value = body.runtime;
  if (
    value !== null &&
    (typeof value !== "string" ||
      !(AGENT_RUNTIME_NAMES as readonly string[]).includes(value))
  ) {
    return json(
      {
        ok: false,
        error: `runtime must be one of ${AGENT_RUNTIME_NAMES.join(", ")}, or null`,
        code: "invalid_body",
      },
      400
    );
  }
  const view = settings.set(value as AgentRuntimeName | null);
  return json(
    {
      ok: false,
      code: "restart_required",
      error:
        view.source === "env"
          ? "THEBE_RUNTIME is set, so it overrides config.json. Unset it and restart Core to use the saved runtime."
          : "Runtime changes take effect after Core restarts.",
      ...view,
    },
    409
  );
}
