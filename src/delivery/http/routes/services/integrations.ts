import {
  discoverServices,
  privateIpv4,
} from "../../../../app/services/service-discovery.ts";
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
    discover?: typeof discoverServices;
  } = {}
): Promise<Response | undefined> {
  const testPath = `${PRODUCT_HTTP_PATH.integrationsSettings}/test`;
  const discoverPath = `${PRODUCT_HTTP_PATH.integrationsSettings}/discover`;
  if (
    context.path !== PRODUCT_HTTP_PATH.integrationsSettings &&
    context.path !== testPath &&
    context.path !== discoverPath
  ) {
    return undefined;
  }

  const { request } = context;
  const configOpts = {
    ...(options.configPath ? { path: options.configPath } : {}),
    ...(options.env ? { env: options.env } : {}),
  };

  if (context.path === discoverPath) {
    if (request.method !== "POST") {
      return json({ ok: false, error: "method not allowed" }, 405);
    }
    const body = await readJson(request);
    const host = typeof body.host === "string" ? body.host.trim() : "";
    if (host && !privateIpv4(host)) {
      return invalidBody("host must be a private IPv4 address");
    }
    return json(
      await (options.discover ?? discoverServices)(
        host ? { hosts: [host], thorough: true } : {}
      )
    );
  }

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
