import { probeIntegrationService } from "../../../../app/services/integration-probe.ts";
import {
  IntegrationsRevisionError,
  IntegrationsValidationError,
  integrationsConfigView,
  loadIntegrationsConfig,
  saveIntegrationsConfig,
} from "../../../../app/config/integrations-config.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, PRODUCT_HTTP_PATH, readJson } from "../../http-helpers.ts";
import { invalidBody } from "../../protocol/parsing.ts";

export async function handleIntegrationsRoutes(
  context: ThebeHttpContext,
  options: {
    configPath?: string;
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<Response | undefined> {
  const testPath = `${PRODUCT_HTTP_PATH.integrationsSettings}/test`;
  if (
    context.path !== PRODUCT_HTTP_PATH.integrationsSettings &&
    context.path !== testPath
  ) {
    return undefined;
  }

  const { request } = context;
  const configOpts = {
    ...(options.configPath ? { path: options.configPath } : {}),
    ...(options.env ? { env: options.env } : {}),
  };

  if (context.path === testPath) {
    if (request.method !== "POST") {
      return json({ ok: false, error: "method not allowed" }, 405);
    }
    const body = await readJson(request);
    const service = typeof body.service === "string" ? body.service.trim() : "";
    if (!service) {
      return invalidBody("service is required");
    }
    const loaded = loadIntegrationsConfig(configOpts);
    const probe = await probeIntegrationService(
      loaded,
      service,
      options.fetchImpl ?? fetch
    );
    return json(probe);
  }

  if (request.method === "GET") {
    return json(integrationsConfigView(configOpts));
  }

  if (request.method !== "PUT") {
    return json({ ok: false, error: "method not allowed" }, 405);
  }

  const blocked = quiescedWrite(context);
  if (blocked) return blocked;

  const body = await readJson(request);
  const revision =
    typeof body.revision === "string" ? body.revision : undefined;
  try {
    const view = saveIntegrationsConfig(body, {
      ...configOpts,
      ...(revision !== undefined ? { revision } : {}),
    });
    return json(view);
  } catch (error) {
    if (error instanceof IntegrationsRevisionError) {
      return json({ ok: false, code: error.code, error: error.message }, 409);
    }
    if (error instanceof IntegrationsValidationError) {
      return invalidBody(error.message);
    }
    throw error;
  }
}
