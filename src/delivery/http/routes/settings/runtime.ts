import type { ThebeHttpContext } from "../../context.ts";
import { json } from "../../http-helpers.ts";

export function handleRuntimeRoutes(
  context: ThebeHttpContext
): Response | undefined {
  if (context.path !== "/v1/runtime" || context.request.method !== "GET")
    return undefined;
  const settings = context.runtimeSettings;
  if (!settings) {
    return json(
      { ok: false, error: "runtime settings unavailable", code: "unavailable" },
      503
    );
  }
  return json(settings.get());
}
