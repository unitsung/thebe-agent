import { AdminApiError } from "../../shared/api.ts";
import type { AdminApi, Json } from "../../shared/types.ts";

export const feeds = {
  ticket: ["/v1/tickets?view=execution", "tickets"],
  schedule: ["/v1/schedules", "schedules"],
  inspection: ["/v1/schedules?kind=recipe", "schedules"],
  worker: ["/v1/subagents", "subagents"],
  background: ["/v1/activity?source=background_task&limit=100", "items"],
} as const;
export type Kind = keyof typeof feeds;
export type Target = { kind: Kind; id: string };
export type Action =
  | "pause"
  | "resume"
  | "stop"
  | "retry"
  | "run"
  | "cancel"
  | "note"
  | "answer"
  | "accept"
  | "reject"
  | "allowPlacement"
  | "denyPlacement";
export type Task = Target & {
  title: string;
  stage: string;
  at: string;
  summary: string;
  actions: Action[];
  started?: string;
  finished?: string;
  next?: string;
  source?: string;
  session?: string;
  executor?: string;
  assignment?: string;
  parent?: string;
  counts?: string;
  criteria?: string[];
  report?: string;
  evidence?: string;
  error?: string;
  artifact?: string;
  pending?: number;
  question?: { id: string; kind: string; text: string; options: string[] };
  placement?: {
    id: string;
    source: string;
    destination: string;
    state: string;
  };
  attempts?: {
    id: string;
    at: string;
    stage: string;
    summary: string;
    evidence: string;
    artifact: string;
  }[];
};
export const taskKey = (task: Target) => task.kind + "/" + task.id;
export async function readPage(api: AdminApi, path: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      api(path),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Task read timed out")),
          12000
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export function field(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
}
export const string = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const strings = (values: unknown) =>
  Array.isArray(values) ? values.map(string).filter(Boolean) : [];
function id(value: unknown) {
  const key = string(value);
  if (!key || key !== value || key === "." || key === "..")
    throw new Error("Incompatible response");
  return key;
}
function counts(current: unknown, total: unknown) {
  if (
    typeof current === "number" &&
    typeof total === "number" &&
    Number.isInteger(current) &&
    Number.isInteger(total) &&
    total > 0 &&
    current >= 0
  )
    return current + " / " + total;
}
export function chatId(value: string | undefined) {
  return value === "thebe-main" ||
    (value && /^thebe-chat-[a-f0-9]{32}$/.test(value))
    ? value
    : undefined;
}

function ticketChat(links: Json) {
  if (links.sourceSessionId !== undefined)
    return typeof links.sourceSessionId === "string"
      ? chatId(links.sourceSessionId)
      : undefined;
  const legacy = new Set<string>();
  if (Array.isArray(links.sessionIds))
    for (const value of links.sessionIds)
      if (typeof value === "string" && chatId(value)) legacy.add(value);
  if (legacy.size === 1) return [...legacy][0];
}

export function linkedTicket(task: Task | undefined, tasks: Task[]) {
  if (!task || task.kind === "ticket") return;
  if (task.parent)
    return tasks.find(
      (item) => item.kind === "ticket" && item.id === task.parent
    );
  if (!task.session || chatId(task.session)) return;
  const matches = tasks.filter(
    (item) => item.kind === "ticket" && item.executor === task.session
  );
  if (matches.length === 1) return matches[0];
}

// Adapted from Web Next's ticket stage, summary and execution projections.
function ticketTask(data: Json): Task {
  const ticket = field(data.ticket),
    execution = field(data.execution),
    controls = field(execution.controls);
  const receipt = field(data.receipt),
    report = field(receipt.report),
    attention = field(receipt.attention);
  const links = field(ticket.links),
    mandate = field(ticket.mandate),
    assignment = field(data.assignment);
  const actions: Action[] = [];
  for (const action of ["pause", "resume", "stop", "retry"] as const)
    if (controls[action] === true) actions.push(action);
  const stage = id(data.stage);
  if (
    !attention.id &&
    ["running", "pausing", "paused"].includes(string(execution.phase))
  )
    actions.push("note");
  const question =
    string(attention.id) && string(attention.question)
      ? {
          id: id(attention.id),
          text: string(attention.question),
          kind: string(attention.kind),
          options: strings(attention.options),
        }
      : undefined;
  if (controls.reply === true && question?.kind === "answer")
    actions.push("answer");
  if (controls.reply === true && question?.kind === "review")
    actions.push("accept", "reject");
  const place = field(receipt.placementAttention ?? receipt.placementReport);
  const placement =
    string(place.id) && string(place.source) && string(place.destination)
      ? {
          id: id(place.id),
          source: String(place.source),
          destination: String(place.destination),
          state: string(place.state),
        }
      : undefined;
  if (
    controls.reply === true &&
    receipt.placementAttention &&
    placement?.state === "pending"
  )
    actions.push("allowPlacement", "denyPlacement");
  return {
    kind: "ticket",
    id: id(ticket.id),
    title: string(ticket.title) || string(mandate.intent) || id(ticket.id),
    stage,
    at: string(execution.updatedAt) || string(ticket.createdAt),
    started: string(assignment.startedAt) || string(ticket.createdAt),
    finished: string(execution.finishedAt),
    source: string(mandate.requester),
    assignment: string(assignment.id),
    session: ticketChat(links),
    executor: string(assignment.goalId) || string(links.legacyGoalId),
    counts: counts(execution.iteration, execution.maxIterations),
    criteria: strings(execution.criteria),
    question,
    placement,
    summary:
      question?.text ||
      string(execution.currentStep) ||
      string(receipt.summary) ||
      string(report.summary) ||
      string(receipt.finalReport),
    report:
      string(receipt.finalReport) ||
      string(report.summary) ||
      string(receipt.summary),
    artifact: string(receipt.artifactId),
    error: string(receipt.error) || string(report.blocker),
    evidence:
      string(report.evidence) || string(field(execution.watchdog).summary),
    pending: Array.isArray(data.pendingPermissions)
      ? data.pendingPermissions.length
      : 0,
    attempts: Array.isArray(ticket.assignments)
      ? ticket.assignments.map((value) => {
          const row = field(value),
            result = field(row.report);
          return {
            id: id(row.id),
            at:
              string(row.endedAt) ||
              string(row.startedAt) ||
              string(row.createdAt),
            stage:
              string(row.endedReason) ||
              string(result.state) ||
              string(row.state),
            summary: string(result.summary),
            evidence: string(result.evidence),
            artifact: string(result.artifactId),
          };
        })
      : [],
    actions,
  };
}
export function project(kind: Kind, value: unknown): Task {
  const row = field(value);
  if (kind === "ticket") return ticketTask(row);
  if (kind === "background") {
    const task = field(row.task);
    const session = id(task.sessionId),
      taskId = id(task.id);
    if (row.type !== "background_task" || row.id !== session + ":" + taskId)
      throw new Error("Incompatible response");
    return {
      kind,
      id: id(row.id),
      session,
      assignment: taskId,
      title: string(task.name) || taskId,
      stage: id(task.status),
      at: string(task.updatedAt),
      started: string(task.startedAt),
      finished: string(task.finishedAt),
      source: string(task.provider),
      summary: string(task.kind),
      artifact: string(task.artifactId),
      error: string(task.error),
      actions: task.status === "running" ? ["stop"] : [],
    };
  }
  if (kind === "worker") {
    const stage = id(row.status);
    const runId = id(row.runId);
    const profile = string(row.profileName);
    return {
      kind,
      id: runId,
      stage,
      source: profile,
      title: profile ? profile + " · " + runId.slice(0, 8) : runId,
      session: id(row.parentSessionId),
      at:
        string(row.finishedAt) ||
        string(row.startedAt) ||
        string(row.createdAt),
      started: string(row.startedAt),
      finished: string(row.finishedAt),
      counts: counts(row.turns, row.maxTurns),
      summary: "",
      report: string(row.result) || string(row.responseText),
      error: string(row.error),
      artifact: string(row.artifactId),
      actions: ["queued", "running"].includes(stage) ? ["cancel"] : [],
    };
  }
  if (
    typeof row.enabled !== "boolean" ||
    (kind === "inspection") !== (row.kind === "recipe")
  )
    throw new Error("Incompatible response");
  const inspection = field(row.lastInspection);
  return {
    kind,
    id: id(row.id),
    title: string(row.title) || id(row.id),
    stage: row.dispatching
      ? "running"
      : row.lastError
        ? "failed"
        : row.enabled
          ? "scheduled"
          : "paused",
    at: string(row.updatedAt),
    started: string(row.lastRunAt),
    next: string(row.nextRunAt),
    session: string(row.lastSessionId),
    summary: string(row.goal) || string(inspection.status),
    criteria: strings(row.criteria),
    source: string(row.cron) || string(field(row.recipe).capability),
    error: string(row.lastError),
    report: string(inspection.status),
    parent: string(field(row.incident).ticketId),
    actions:
      row.dispatching || row.quarantined
        ? []
        : [row.enabled ? "pause" : "resume", "run"],
  };
}
export type Problem = {
  kind: Kind;
  reason: "unavailable" | "denied" | "partial";
};
export async function loadTasks(api: AdminApi) {
  const problems: Problem[] = [];
  const pages = await Promise.all(
    (Object.keys(feeds) as Kind[]).map(async (kind) => {
      const [base, key] = feeds[kind];
      const rows: Task[] = [];
      const cursors = new Set<string>();
      let path: string = base;
      try {
        for (;;) {
          const page = await readPage(api, path);
          const values = page[key];
          if (!Array.isArray(values)) throw new Error("Incompatible response");
          for (const value of values) rows.push(project(kind, value));
          const cursor = string(page.nextCursor);
          if (!cursor || kind !== "background") break;
          if (cursors.has(cursor) || cursors.size >= 19) {
            problems.push({ kind, reason: "partial" });
            break;
          }
          cursors.add(cursor);
          path = base + "&cursor=" + encodeURIComponent(cursor);
        }
      } catch (error) {
        problems.push({
          kind,
          reason: rows.length
            ? "partial"
            : error instanceof AdminApiError &&
                [401, 403].includes(error.status)
              ? "denied"
              : "unavailable",
        });
      }
      return rows;
    })
  );
  const unique = new Map(pages.flat().map((task) => [taskKey(task), task]));
  return {
    tasks: [...unique.values()].sort((a, b) => b.at.localeCompare(a.at)),
    problems,
  };
}
