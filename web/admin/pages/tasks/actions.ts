import type { AdminApi, Json } from "../../shared/types.ts";
import {
  field,
  project,
  readPage,
  string,
  type Action,
  type Target,
  type Task,
} from "./catalog.ts";

function segment(value: string | undefined) {
  if (!value || value === "." || value === "..")
    throw new Error("Incompatible response");
  return encodeURIComponent(value);
}
function endpoint(target: Target) {
  const path =
    target.kind === "ticket"
      ? "tickets"
      : target.kind === "worker"
        ? "subagents"
        : target.kind === "background"
          ? "activity"
          : "schedules";
  return "/v1/" + path + "/" + segment(target.id);
}
function checked(target: Target, data: Json) {
  const result = project(target.kind, data);
  if (result.id !== target.id) throw new Error("Incompatible response");
  return result;
}
export async function readTask(api: AdminApi, target: Target) {
  const data = await readPage(
    api,
    endpoint(target) + (target.kind === "ticket" ? "/execution" : "")
  );
  return checked(target, data);
}
export type LogEntry = { at: string; type: string; detail: string };
// Web Next's execution log keeps readable worker summaries, never raw tool arguments.
export async function readLog(
  api: AdminApi,
  target: Target
): Promise<LogEntry[]> {
  if (target.kind !== "ticket" && target.kind !== "worker") return [];
  const data = await readPage(api, endpoint(target) + "/log");
  const events = target.kind === "ticket" ? data.events : data.activity;
  if (!Array.isArray(events)) throw new Error("Incompatible response");
  return events.flatMap((value) => {
    const entry = field(value);
    if (target.kind === "ticket" && entry.ticketId !== target.id) return [];
    if (target.kind === "worker" && entry.kind === "thinking") return [];
    const worker = field(entry.worker);
    const parts = [
      entry.title,
      entry.message,
      entry.summary,
      entry.critique,
      entry.status,
      entry.phase,
      worker.role,
      worker.status,
      worker.title,
    ]
      .map(string)
      .filter(Boolean);
    return [
      {
        at: string(entry.at),
        type: string(entry.type) || string(entry.kind),
        detail: [...new Set(parts)].join(" · "),
      },
    ];
  });
}
export class StaleTask extends Error {}
export class UnconfirmedAction extends Error {}
export async function performAction(
  api: AdminApi,
  shown: Task,
  action: Action,
  text = ""
) {
  if (!shown.actions.includes(action)) throw new StaleTask();
  const current = await readTask(api, shown);
  if (
    !current.actions.includes(action) ||
    current.stage !== shown.stage ||
    current.title !== shown.title ||
    current.assignment !== shown.assignment ||
    current.session !== shown.session ||
    current.executor !== shown.executor ||
    current.source !== shown.source ||
    current.started !== shown.started ||
    JSON.stringify(current.question) !== JSON.stringify(shown.question) ||
    JSON.stringify(current.placement) !== JSON.stringify(shown.placement) ||
    (["schedule", "inspection"].includes(current.kind) &&
      current.at !== shown.at) ||
    (["accept", "reject"].includes(action) &&
      (current.report !== shown.report || current.evidence !== shown.evidence))
  )
    throw new StaleTask();
  let path = endpoint(current) + "/" + action;
  let method = "POST";
  let body: Json = {};
  if (current.kind === "background") {
    path =
      "/v1/session/" +
      segment(current.session) +
      "/background-task/" +
      segment(current.assignment) +
      "/stop";
  } else if (current.kind === "schedule" || current.kind === "inspection") {
    if (action !== "run") {
      path = endpoint(current);
      method = "PATCH";
      body = { enabled: action === "resume" };
    }
  } else if (action === "note") {
    if (!text.trim()) throw new StaleTask();
    body = { note: text.trim() };
  } else if (action === "allowPlacement" || action === "denyPlacement") {
    if (!current.placement) throw new StaleTask();
    path = endpoint(current) + "/reply";
    body = {
      placementId: current.placement.id,
      placementDecision: action === "allowPlacement" ? "allow" : "deny",
    };
  } else if (
    action === "answer" ||
    action === "accept" ||
    action === "reject"
  ) {
    if (!current.question || (action === "answer" && !text.trim()))
      throw new StaleTask();
    path = endpoint(current) + "/reply";
    body = {
      attentionId: current.question.id,
      ...(action === "answer" ? { answer: text.trim() } : { decision: action }),
    };
  }
  const result = await api(path, method, body);
  try {
    if (current.kind === "background") {
      if (result.ok !== true) throw new UnconfirmedAction();
      return await readTask(api, current);
    }
    const receipt = checked(current, result);
    if (method === "PATCH" && result.enabled !== body.enabled)
      throw new UnconfirmedAction();
    return receipt;
  } catch {
    throw new UnconfirmedAction();
  }
}

// Reuse a key after a lost response, and allocate a distinct key for edited work.
export function ticketRequest(
  task: string,
  previous?: { task: string; idempotencyKey: string }
) {
  if (!task.trim()) throw new Error("Task required");
  return previous?.task === task.trim()
    ? previous
    : {
        task: task.trim(),
        idempotencyKey:
          "web-" + crypto.getRandomValues(new Uint32Array(4)).join("-"),
      };
}
export async function createTicket(
  api: AdminApi,
  request: ReturnType<typeof ticketRequest>
) {
  return project("ticket", await api("/v1/tickets", "POST", request));
}
