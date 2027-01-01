import type { AdminApi, Json } from "../../shared/types.ts";
import { readPending, detailPath, type Pending } from "./pending.ts";

export function canApprove(row: Pending) {
  if (!row.target?.trim() || !Number.isFinite(Date.parse(row.at))) return false;
  switch (row.source) {
    case "activity": {
      const a = row.action;
      return (
        !!a?.diagnosisRunId &&
        !!a.idempotencyKey &&
        a.resource.kind === "container" &&
        !!a.resource.id &&
        (a.actionId === "container_restart" ||
          (a.actionId === "container_start" &&
            a.diagnosisRunId.startsWith("inspection-")))
      );
    }
    case "decisions":
      return row.target !== "Decision";
    case "permissions":
    case "mcp-approvals":
      return !!row.hasArgs;
    default:
      return false;
  }
}

export type Outcome = {
  state:
    | "stale"
    | "unavailable"
    | "unknown"
    | "denied"
    | "allowed"
    | "created"
    | "dismissed"
    | "executed"
    | "verified"
    | "failed"
    | "unverified";
  ticketId?: string;
  receiptId?: string;
};
const unknown: Outcome = { state: "unknown" };

export async function resolvePending(
  api: AdminApi,
  shown: Pending,
  allow: boolean,
  active = () => true
): Promise<Outcome> {
  const row = await readPending(api, shown);
  if (
    !active() ||
    !row ||
    JSON.stringify({ ...row, related: [] }) !==
      JSON.stringify({ ...shown, related: [] }) ||
    (allow && !canApprove(row))
  )
    return { state: "stale" };
  const path = detailPath(row);
  const response = allow ? "allow" : "deny";
  const post = async (url: string, body: unknown): Promise<Json> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        api(url, "POST", body),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Unconfirmed decision")),
            30000
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  // Only the read can be retried safely. A missing write receipt is inconclusive.
  try {
    switch (row.source) {
      case "tickets":
        return { state: "stale" };
      case "permissions": {
        const result = await post(path + "/resolve", {
          response,
          remember: false,
          rememberScope: "request",
        });
        return result.ok === true
          ? { state: allow ? "allowed" : "denied" }
          : unknown;
      }
      case "mcp-approvals": {
        const result = await post(path + "/resolve", { response });
        if (result.id !== row.id || result.tool !== row.target) return unknown;
        if (!allow)
          return result.status === "denied" ? { state: "denied" } : unknown;
        return result.status === "succeeded"
          ? { state: "executed" }
          : result.status === "failed"
            ? { state: "failed" }
            : unknown;
      }
      case "decisions": {
        const result = await post(path + (allow ? "/accept" : "/dismiss"), {});
        const decision = result.decision as Json | undefined;
        if (!allow)
          return decision?.id === row.id && decision.dismissed === true
            ? { state: "dismissed" }
            : unknown;
        const ticketId = (result.ticket as Json | undefined)?.id;
        return result.decisionId === row.id &&
          typeof ticketId === "string" &&
          ticketId
          ? { state: "created", ticketId }
          : unknown;
      }
      case "activity": {
        if (!allow)
          return (await post(path + "/deny", {})).ok === true
            ? { state: "denied" }
            : unknown;
        const a = row.action!;
        const result = await post("/v1/action", {
          ...a,
          approval: {
            approved: true,
            approvedAt: new Date().toISOString(),
            client: "web",
          },
        });
        const receiptId = result.receiptId;
        const action = result.action as Json | undefined;
        const resource = result.resource as Json | undefined;
        if (
          typeof receiptId !== "string" ||
          !receiptId ||
          result.actionId !== a.actionId ||
          resource?.id !== a.resource.id ||
          resource?.instanceId !== a.resource.instanceId ||
          result.diagnosisRunId !== a.diagnosisRunId ||
          result.idempotencyKey !==
            (a.diagnosisRunId?.startsWith("inspection-")
              ? a.diagnosisRunId
              : a.idempotencyKey)
        )
          return unknown;
        if (!action || action.outcomeUncertain)
          return { ...unknown, receiptId };
        if (action.status === "failed") return { state: "failed", receiptId };
        if (action.status !== "succeeded") return { ...unknown, receiptId };
        return {
          state:
            (result.verification as Json | undefined)?.status === "passed"
              ? "verified"
              : "unverified",
          receiptId,
        };
      }
    }
  } catch {
    return unknown;
  }
}
