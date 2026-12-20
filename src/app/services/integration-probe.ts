import {
  INTEGRATION_SERVICE_IDS,
  type LoadedIntegrationsConfig,
} from "../config/integrations-config.ts";
import { probeConfiguredService } from "../../plugins/integrations/probes.ts";
import {
  probeHttp,
  type ProbeResult,
} from "../../plugins/integrations/http-probe.ts";

export async function probeIntegrationService(
  loaded: LoadedIntegrationsConfig,
  service: string,
  fetchImpl: typeof fetch
): Promise<ProbeResult> {
  const { services } = loaded;
  if (service.startsWith("serviceApis:")) {
    const apiId = service.slice("serviceApis:".length);
    const api = services.serviceApis?.find((entry) => entry.id === apiId);
    if (!api) {
      return {
        ok: false,
        service,
        status: "unconfigured",
        detail: `OpenAPI service '${apiId}' is not configured.`,
      };
    }
    const target =
      api.openapiURL ?? `${api.baseURL}${api.openapiPath ?? "/openapi.json"}`;
    return probeHttp(service, target, { headers: api.headers }, fetchImpl);
  }

  const id = INTEGRATION_SERVICE_IDS.find((candidate) => candidate === service);
  if (!id) {
    return {
      ok: false,
      service,
      status: "unknown",
      detail: `Unknown integration service: ${service}`,
    };
  }

  return probeConfiguredService(services, id, fetchImpl);
}
