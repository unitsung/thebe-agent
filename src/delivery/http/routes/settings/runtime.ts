import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { AGENT_RUNTIME_NAMES } from "../../../../app/runtime/runtime-registry.ts";
import type { AgentRuntimeName } from "../../../../app/runtime/runtime-registry.ts";
import { RuntimeSwitchError } from "../../../../app/runtime/runtime-settings.ts";

/** Reads or switches the runtime the Core process runs. */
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
  const blocked = quiescedWrite(context);
  if (blocked) return blocked;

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
  if (settings.apply && settings.get().source !== "env") {
    try {
      const view = await settings.apply(value as AgentRuntimeName | null);
      return json({ ok: true, ...view });
    } catch (error) {
      return json(
        {
          ok: false,
          code:
            error instanceof RuntimeSwitchError
              ? error.code
              : "runtime_switch_failed",
          error: error instanceof Error ? error.message : String(error),
          ...settings.get(),
        },
        409
      );
    }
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
