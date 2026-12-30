import { reportPeriod } from "../../../../agent/observability/report-schema.ts";
import { agentUnavailable, type ThebeHttpContext } from "../../context.ts";
import { json } from "../../http-helpers.ts";
import { invalidBody } from "../../protocol/parsing.ts";

export async function handleReportRoutes(context: ThebeHttpContext) {
  if (
    context.request.method !== "GET" ||
    context.path !== "/v1/reports/operations"
  )
    return;
  if (!context.agent) return agentUnavailable();
  const query = context.url.searchParams;
  const period = reportPeriod.safeParse(query.get("period") ?? "daily");
  const offset = query.get("offset") ?? "0";
  if (
    !period.success ||
    !/^(?:0|[1-9]\d?)$/.test(offset) ||
    Number(offset) > 52 ||
    query.getAll("period").length > 1 ||
    query.getAll("offset").length > 1
  )
    return invalidBody(
      "Expected daily or weekly period and an offset from 0 to 52"
    );
  try {
    return json(
      await context.agent.operationsReport(period.data, Number(offset))
    );
  } catch {
    return json({ ok: false, error: "Operations report unavailable" }, 503);
  }
}
