import {
  machineName,
  type MachineServices,
} from "../../../../app/instances/machines.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { invalidBody, notFound } from "../../protocol/parsing.ts";
import { probeIntegrationService } from "../../../../app/services/integration-probe.ts";

const servicesPath = "/v1/machines/services";

export async function handleMachineRoutes(
  context: ThebeHttpContext,
  machines?: MachineServices
): Promise<Response | undefined> {
  if (!machines) return undefined;
  const { path, request, parts } = context;
  if (path === "/v1/instances" && request.method === "GET") {
    if (!context.caller)
      return json(
        {
          ok: false,
          code: "unauthorized",
          error: "Full-access Core token required",
        },
        401
      );
    try {
      const instances = await machines.instances((config, id) =>
        probeIntegrationService(config, id, (input, init) =>
          fetch(input, { ...init, redirect: "error" })
        )
      );
      return json({ instances }, 200, { "cache-control": "no-store" });
    } catch {
      return json(
        {
          ok: false,
          code: "instances_unavailable",
          error: "Service directory unavailable",
        },
        503
      );
    }
  }
  if (path === servicesPath && request.method === "GET")
    return json({ services: await machines.list() });
  if (!path.startsWith(`${servicesPath}/`)) return undefined;
  const assignment = request.method === "PATCH" && parts.length === 4;
  const check =
    request.method === "POST" && parts.length === 5 && parts[4] === "check";
  if (!assignment && !check) return undefined;
  let id: string;
  try {
    id = decodeURIComponent(parts[3] ?? "");
  } catch {
    return invalidBody("Invalid machine service identifier");
  }
  if (check) {
    const service = await machines.check(id);
    return service ? json({ service }) : notFound("Machine service not found");
  }
  const blocked = quiescedWrite(context);
  if (blocked) return blocked;
  const body = await readJson(request);
  const name = machineName(body.machine);
  if (name === undefined)
    return invalidBody("machine must be a name of at most 80 characters");
  return (await machines.assign(id, name))
    ? json({ ok: true })
    : notFound("Machine service not found");
}
