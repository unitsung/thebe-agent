import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { httpError } from "../../types.ts";
import { hashParameters } from "../../security/audit-log.ts";
import { redactToolOutput } from "../../security/redaction.ts";
import type { ThebeAgent } from "../../interface.ts";
import type { ActivityRecord } from "../../activity/types.ts";
import type { createIncidentRestarts } from "./incident-restart.ts";
import type { GoalRun } from "../../types.ts";
import type { GoalSchedule, Schedule, ScheduleInput } from "./types.ts";
import { recipeInput, recipeSchedule } from "./recipe-schema.ts";
import { pendingIncidentUpdate, type RecipeRunner } from "./recipes.ts";
import { isValidTimeZone, parseCron } from "./cron.ts";
import {
  firstOccurrence,
  followingOccurrence,
  recurrenceChanged as cadenceChanged,
} from "./cadence.ts";
import type { BackgroundBudgetService } from "../../observability/usage/budget.ts";

const isCapacity = (row: ScheduleInput) =>
  row.recipe?.capability === "storage_space";

type GoalPort = Pick<ThebeAgent, "createSession" | "startGoal" | "listGoals">;

// Keep replay metadata on the same atomic record as the reservation.
type StoredSchedule = Schedule & {
  creation?: { key: string; digest: string };
  manualRequests?: string[];
};
function requestKey(requestId: string | undefined) {
  if (requestId === undefined) return;
  if (typeof requestId !== "string" || !/^[a-f0-9]{32}$/.test(requestId))
    throw httpError(400, "Invalid schedule request ID", "invalid_body");
  return hashParameters(requestId);
}

/** A single Core process owns scheduling. Reservations are durable before a
 * Goal starts; an interrupted dispatch is never replayed after restart. */
export function createScheduleApi(options: {
  dir?: string;
  now: () => Date;
  goals: GoalPort;
  recipes?: RecipeRunner;
  restarts?: ReturnType<typeof createIncidentRestarts>;
  onGoalStarted?: (
    run: GoalRun,
    schedule: GoalSchedule
  ) => Promise<void> | void;
  checkWritable: () => void;
  isQuiesced: () => boolean;
  backgroundBudget?: Pick<BackgroundBudgetService, "exhausted">;
}) {
  let rows: StoredSchedule[] = [];
  let loaded = false;
  let chain = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;

  async function persist(next: Schedule[], changed?: Schedule) {
    if (options.dir) {
      await mkdir(options.dir, { recursive: true });
      // Old readers reject a whole schedule file containing an unknown recipe.
      for (const capacity of changed ? [isCapacity(changed)] : [false, true]) {
        const data = JSON.stringify(
          next.filter((item) => isCapacity(item) === capacity)
        );
        if (!changed && data === "[]") continue;
        const temporary = join(options.dir, `${randomUUID()}.tmp`);
        await writeFile(temporary, data, { encoding: "utf8", mode: 0o600 });
        await rename(
          temporary,
          join(
            options.dir,
            capacity ? "capacity-schedules.json" : "schedules.json"
          )
        );
      }
    }
    const prior =
      changed?.kind === "recipe"
        ? rows.find((item) => item.id === changed.id)
        : undefined;
    rows = next;
    if (
      prior?.kind === "recipe" &&
      prior.incident?.ticketId &&
      !next.some(
        (item) =>
          item.kind === "recipe" &&
          item.incident?.ticketId === prior.incident?.ticketId
      )
    )
      await options.restarts?.withdraw(prior.incident.ticketId);
  }

  async function load() {
    if (loaded) return;
    const dir = options.dir;
    if (dir) {
      const read = async (file: string, capacity: boolean) => {
        const text = await readFile(join(dir, file), "utf8").catch((error) => {
          if (error.code === "ENOENT") return "[]";
          throw error;
        });
        const values: unknown = JSON.parse(text);
        if (
          !Array.isArray(values) ||
          // An older Core can fill its own file while storage plans are hidden.
          values.length > 200 ||
          values.some((row) => !row || isCapacity(row) !== capacity)
        )
          throw new Error("Invalid schedule store");
        return values;
      };
      const data = [
        ...(await read("schedules.json", false)),
        ...(await read("capacity-schedules.json", true)),
      ];
      rows = data.map((value) => {
        const row: Schedule =
          value?.kind === "recipe" ? recipeSchedule.parse(value) : value;
        validate(
          row.kind === "recipe"
            ? {
                kind: row.kind,
                title: row.title,
                recipe: row.recipe,
                startAt: row.startAt,
                intervalMinutes: row.intervalMinutes,
                cron: row.cron,
                timeZone: row.timeZone,
              }
            : row
        );
        if (!row.id || typeof row.enabled !== "boolean")
          throw new Error("Invalid schedule store");
        return row.dispatching
          ? {
              ...row,
              dispatching: false,
              lastError:
                row.kind === "recipe"
                  ? "Core restarted during inspection."
                  : "Core restarted during dispatch; inspect the linked Goal before scheduling another run.",
            }
          : row;
      });
      await persist(rows);
    }
    loaded = true;
  }

  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = chain.then(async () => {
      await load();
      return operation();
    });
    chain = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  const copy = ({
    creation: _creation,
    manualRequests: _requests,
    ...row
  }: StoredSchedule): Schedule => structuredClone(row);
  const find = (id: string) => {
    const row = rows.find((row) => row.id === id);
    if (!row) throw httpError(404, "Schedule not found");
    return row;
  };
  async function save(row: Schedule) {
    await persist(
      rows.map((value) => (value.id === row.id ? row : value)),
      row
    );
  }

  function recipes() {
    if (!options.recipes)
      throw httpError(503, "Inspection recipes are unavailable");
    return options.recipes;
  }

  async function dispatch(row: StoredSchedule, manual = false) {
    options.checkWritable();
    if (row.kind === "recipe") {
      if (row.quarantined)
        throw httpError(409, "Revise the quarantined recipe first");
      if (pendingIncidentUpdate(row))
        throw httpError(409, "Inspection incident update pending");
      const stamp = options.now().toISOString();
      const reserved = {
        ...(manual ? row : advance(row)),
        lastRunAt: stamp,
        updatedAt: stamp,
        dispatching: true,
        lastError: undefined,
        lastInspection: undefined,
      };
      await save(reserved);
      const completed = await recipes().run(
        { ...reserved, lastInspection: row.lastInspection },
        manual
      );
      // Persist the trigger before entering the Ticket and notification stores.
      await save(completed);
      if (pendingIncidentUpdate(completed))
        await save(await recipes().syncIncident(completed));
      return;
    }
    if (!manual && (await options.backgroundBudget?.exhausted())) {
      await save({
        ...advance(row),
        lastError:
          "Occurrence skipped because today's background token budget is spent.",
      });
      return;
    }
    const previous = row.lastSessionId
      ? (await options.goals.listGoals()).find(
          (goal) => goal.thebeSessionId === row.lastSessionId
        )
      : undefined;
    if (
      previous &&
      ["running", "pausing", "paused"].includes(previous.status)
    ) {
      if (manual)
        throw httpError(
          409,
          "The previous scheduled Goal is still active; finish or stop it first"
        );
      await save({
        ...advance(row),
        lastError:
          "Occurrence skipped because the previous Goal is still active.",
      });
      return;
    }
    const stamp = options.now().toISOString();
    const reserved: GoalSchedule = {
      ...(manual ? row : advance(row)),
      lastRunAt: stamp,
      updatedAt: stamp,
      lastSessionId: undefined,
      lastError: undefined,
      dispatching: true,
    };
    await save({ ...reserved });
    try {
      const session = await options.goals.createSession({
        title: row.title,
        labels: { kind: "goal", scheduleId: row.id },
        model: row.model,
        setActive: false,
      });
      reserved.lastSessionId = session.thebeSessionId;
      reserved.recentSessionIds = [
        session.thebeSessionId,
        ...(row.recentSessionIds ??
          (row.lastSessionId ? [row.lastSessionId] : [])),
      ].slice(0, 20);
      await save({ ...reserved });
      const run = await options.goals.startGoal({
        thebeSessionId: session.thebeSessionId,
        goal: row.goal,
        criteria: row.criteria,
        maxIterations: row.maxIterations,
        ...(row.acceptMode === "observe" ? { observe: true } : {}),
        ...(row.allowAsk ? { allowAsk: true } : {}),
        ...(row.reviewBeforeDone ? { reviewBeforeDone: true } : {}),
      });
      await options.onGoalStarted?.(run, reserved);
      await save({ ...reserved, dispatching: false });
    } catch (error) {
      await save({
        ...reserved,
        dispatching: false,
        lastError: redactToolOutput(
          error instanceof Error ? error.message : String(error)
        ).slice(0, 2000),
      });
      if (manual) throw error;
    }
  }

  /** When a new or edited schedule first runs: its start, or for a cron the first match at or after it. */
  function firstRun(input: ScheduleInput): string {
    const next = firstOccurrence(input);
    if (next === undefined)
      throw httpError(
        400,
        "cron never matches a time in the next five years",
        "invalid_body"
      );
    return next;
  }

  function advance<T extends Schedule>(row: T): T {
    const now = options.now();
    const nextRunAt = followingOccurrence(
      row,
      row.nextRunAt ?? row.startAt,
      now.getTime()
    );
    return {
      ...row,
      ...(nextRunAt ? {} : { enabled: false }),
      nextRunAt,
      updatedAt: now.toISOString(),
    };
  }

  async function tick() {
    return serial(async () => {
      if (options.isQuiesced()) return;
      for (const row of rows.slice()) {
        if (row.kind === "recipe") {
          const pending = pendingIncidentUpdate(row);
          if (pending) {
            if (
              !pending.retryAt ||
              Date.parse(pending.retryAt) <= options.now().getTime()
            )
              await save(await recipes().syncIncident(row));
            continue;
          }
        }
        if (
          row.enabled &&
          row.nextRunAt &&
          Date.parse(row.nextRunAt) <= options.now().getTime()
        )
          await dispatch(row);
      }
    });
  }
  function arm() {
    if (!active) return;
    timer = setTimeout(() => {
      void tick()
        .catch(() => {
          /* Store failures remain visible on reads; retry without dispatching unpersisted work. */
        })
        .finally(arm);
    }, 1000);
    timer.unref();
  }

  return {
    listSchedules: () => serial(async () => rows.map(copy)),
    getSchedule: (id: string) => serial(async () => copy(find(id))),
    requestInspectionRestart: (
      id: string,
      ticketId: string,
      resource?: string,
      start = false
    ) =>
      serial(async () => {
        options.checkWritable();
        const row = find(id);
        if (row.kind !== "recipe")
          throw httpError(404, "Inspection schedule not found");
        if (!options.restarts)
          throw httpError(503, "Restart approvals unavailable");
        return options.restarts.request(row, ticketId, resource, start);
      }),
    recheckInspection: (ticketId: string) =>
      serial(async () => {
        const row = rows.find(
          (item) =>
            item.kind === "recipe" && item.incident?.ticketId === ticketId
        );
        if (
          row?.kind === "recipe" &&
          !row.quarantined &&
          !pendingIncidentUpdate(row)
        )
          await dispatch(row, true);
      }),
    validateInspectionRestart: (record: ActivityRecord) =>
      serial(async () => {
        const row = rows.find(
          (item) =>
            item.kind === "recipe" &&
            item.incident?.ticketId === record.inspectionTicketId
        );
        if (row?.kind !== "recipe" || !options.restarts) return false;
        return options.restarts.validate(row, record);
      }),
    createSchedule: (input: ScheduleInput, requestId?: string) =>
      serial(async () => {
        options.checkWritable();
        const normalized = validate(input);
        const key = requestKey(requestId);
        if (key && normalized.kind === "recipe")
          throw httpError(
            400,
            "Request ID is only supported for Goal schedules",
            "invalid_body"
          );
        const creation = key
          ? { key, digest: hashParameters(normalized) }
          : undefined;
        if (creation) {
          const earlier = rows.find(
            (row) => row.creation?.key === creation.key
          );
          if (earlier) {
            if (earlier.creation?.digest !== creation.digest)
              throw httpError(
                409,
                "Schedule request ID already used",
                "request_conflict"
              );
            return copy(earlier);
          }
        }
        if (normalized.kind === "recipe") recipes().check(normalized);
        if (rows.length >= 200)
          throw httpError(409, "Schedule limit reached (200)");
        const stamp = options.now().toISOString();
        const row: StoredSchedule = {
          ...normalized,
          ...(creation ? { creation } : {}),
          id: randomUUID(),
          enabled: true,
          createdAt: stamp,
          updatedAt: stamp,
          nextRunAt: firstRun(normalized),
        };
        await persist([...rows, row], row);
        return copy(row);
      }),
    updateSchedule: (id: string, input: ScheduleInput) =>
      serial(async () => {
        options.checkWritable();
        const row = find(id);
        const normalized = validate(input);
        if (normalized.kind !== row.kind)
          throw httpError(
            400,
            "Cannot change a schedule's kind",
            "invalid_body"
          );
        if (isCapacity(normalized) !== isCapacity(row))
          throw httpError(
            400,
            "Create a separate storage inspection",
            "invalid_body"
          );
        if (row.kind === "recipe" && pendingIncidentUpdate(row))
          throw httpError(409, "Inspection incident update pending");
        if (normalized.kind === "recipe") recipes().check(normalized);
        // Editing a title or goal must not move the next run. Recompute only
        // when the recurrence itself changed, and skip occurrences already
        // missed instead of firing one as soon as the edit is saved.
        const recurrenceChanged = cadenceChanged(normalized, row);
        const edited: StoredSchedule = {
          ...normalized,
          id: row.id,
          createdAt: row.createdAt,
          enabled: row.enabled,
          updatedAt: options.now().toISOString(),
          nextRunAt: recurrenceChanged ? firstRun(normalized) : row.nextRunAt,
          lastRunAt: row.lastRunAt,
          lastError: row.lastError,
          dispatching: row.dispatching,
        };
        if (edited.kind !== "recipe" && row.kind !== "recipe") {
          edited.lastSessionId = row.lastSessionId;
          edited.recentSessionIds = row.recentSessionIds;
          edited.creation = row.creation;
          edited.manualRequests = row.manualRequests;
        } else if (
          edited.kind === "recipe" &&
          row.kind === "recipe" &&
          !row.quarantined
        ) {
          const samePolicy =
            JSON.stringify(row.recipe) === JSON.stringify(edited.recipe);
          if (samePolicy) {
            edited.lastInspection = row.lastInspection;
            edited.consecutiveDrift = row.consecutiveDrift;
          }
          // Threshold edits reset pending samples but keep an open incident on the same disks.
          if (
            samePolicy ||
            (isCapacity(row) &&
              row.recipe.instanceId === edited.recipe.instanceId &&
              row.recipe.connectionRevision ===
                edited.recipe.connectionRevision)
          ) {
            edited.capacityBaseline = row.capacityBaseline;
            edited.capacityAlerts = row.capacityAlerts;
            edited.incident = row.incident;
          }
        }
        const futureRun =
          edited.nextRunAt &&
          Date.parse(edited.nextRunAt) > options.now().getTime();
        const updated =
          recurrenceChanged && row.enabled && !futureRun
            ? advance(edited)
            : edited;
        if (!updated.enabled) updated.nextRunAt = undefined;
        await save(updated);
        return copy(updated);
      }),
    setScheduleEnabled: (id: string, enabled: boolean) =>
      serial(async () => {
        options.checkWritable();
        const row = find(id);
        if (enabled && row.kind === "recipe" && row.quarantined)
          throw httpError(409, "Revise the quarantined recipe first");
        let updated: Schedule = {
          ...row,
          enabled,
          updatedAt: options.now().toISOString(),
          nextRunAt: enabled ? (row.nextRunAt ?? row.startAt) : undefined,
        };
        // Resuming recurrence skips missed occurrences; a one-shot past time is
        // explicitly scheduled for the next tick.
        if (
          enabled &&
          (row.intervalMinutes || row.cron) &&
          Date.parse(updated.nextRunAt!) < options.now().getTime()
        )
          updated = advance(updated);
        await save(updated);
        return copy(updated);
      }),
    deleteSchedule: (id: string) =>
      serial(async () => {
        options.checkWritable();
        const deleted = find(id);
        await persist(
          rows.filter((row) => row.id !== id),
          deleted
        );
      }),
    runSchedule: (id: string, requestId?: string, expectedUpdatedAt?: string) =>
      serial(async () => {
        options.checkWritable();
        const row = find(id);
        const key = requestKey(requestId);
        if (key && row.kind === "recipe")
          throw httpError(
            400,
            "Request ID is only supported for Goal schedules",
            "invalid_body"
          );
        if (key && row.manualRequests?.includes(key))
          throw httpError(
            409,
            "Run already requested. Check schedule history.",
            "request_conflict"
          );
        if (
          expectedUpdatedAt !== undefined &&
          expectedUpdatedAt !== row.updatedAt
        )
          throw httpError(
            409,
            "Schedule changed. Refresh and retry.",
            "schedule_changed"
          );
        await dispatch(
          key
            ? {
                ...row,
                manualRequests: [key, ...(row.manualRequests ?? [])].slice(
                  0,
                  32
                ),
              }
            : row,
          true
        );
        return copy(find(id));
      }),
    tick,
    start() {
      if (!active) {
        active = true;
        arm();
      }
    },
    async stop() {
      active = false;
      if (timer) clearTimeout(timer);
      await chain;
    },
  };
}

export function validate(input: ScheduleInput): ScheduleInput {
  if (!input || typeof input !== "object")
    throw httpError(400, "Invalid schedule", "invalid_body");
  const text = (value: unknown, name: string, max: number) => {
    if (typeof value !== "string" || !value.trim() || value.length > max)
      throw httpError(
        400,
        `${name} must contain 1-${max} characters`,
        "invalid_body"
      );
    return value.trim();
  };
  const title = text(input.title, "title", 200);
  if (
    typeof input.startAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      input.startAt
    ) ||
    !Number.isFinite(Date.parse(input.startAt))
  )
    throw httpError(400, "startAt must be an ISO date-time", "invalid_body");
  if (
    input.intervalMinutes !== undefined &&
    (!Number.isInteger(input.intervalMinutes) ||
      input.intervalMinutes < 5 ||
      input.intervalMinutes > 525600)
  )
    throw httpError(
      400,
      "intervalMinutes must be an integer from 5 to 525600",
      "invalid_body"
    );
  if (input.cron !== undefined) {
    if (typeof input.cron !== "string" || input.cron.length > 100)
      throw httpError(
        400,
        "cron must be a string of at most 100 characters",
        "invalid_body"
      );
    if (input.intervalMinutes !== undefined)
      throw httpError(
        400,
        "send either cron or intervalMinutes, not both",
        "invalid_body"
      );
    try {
      parseCron(input.cron);
    } catch (error) {
      throw httpError(
        400,
        input.kind === "recipe"
          ? "Invalid recipe cron expression"
          : `invalid cron: ${(error as Error).message}`,
        "invalid_body"
      );
    }
  }
  if (
    input.timeZone !== undefined &&
    (typeof input.timeZone !== "string" || !isValidTimeZone(input.timeZone))
  )
    throw httpError(
      400,
      "timeZone must be an IANA time zone such as Asia/Shanghai",
      "invalid_body"
    );
  const cadence = {
    title,
    startAt: new Date(input.startAt).toISOString(),
    intervalMinutes: input.intervalMinutes,
    ...(input.cron
      ? {
          cron: input.cron.trim().replace(/\s+/g, " "),
          timeZone: input.timeZone ?? hostZone(),
        }
      : {}),
  };
  if (input.kind === "recipe") {
    const parsed = recipeInput.safeParse(input);
    if (!parsed.success)
      throw httpError(400, "Invalid inspection recipe", "invalid_body");
    return { ...cadence, kind: "recipe", recipe: parsed.data.recipe };
  }
  if (input.kind !== undefined || input.recipe !== undefined)
    throw httpError(400, "Invalid schedule kind", "invalid_body");
  const goal = text(input.goal, "goal", 16000);
  if (
    input.maxIterations !== undefined &&
    (!Number.isSafeInteger(input.maxIterations) || input.maxIterations < 1)
  )
    throw httpError(
      400,
      "maxIterations must be a positive integer",
      "invalid_body"
    );
  if (
    input.criteria !== undefined &&
    (!Array.isArray(input.criteria) ||
      input.criteria.length > 32 ||
      input.criteria.some(
        (value) =>
          typeof value !== "string" || !value.trim() || value.length > 2000
      ))
  )
    throw httpError(
      400,
      "criteria must contain up to 32 nonempty strings",
      "invalid_body"
    );
  if (
    input.acceptMode !== undefined &&
    input.acceptMode !== "auto" &&
    input.acceptMode !== "observe"
  )
    throw httpError(400, "acceptMode must be auto or observe", "invalid_body");
  for (const flag of ["allowAsk", "reviewBeforeDone"] as const) {
    if (input[flag] !== undefined && typeof input[flag] !== "boolean")
      throw httpError(400, `${flag} must be true or false`, "invalid_body");
  }
  const model = input.model;
  if (
    model !== undefined &&
    (!model ||
      typeof model !== "object" ||
      typeof model.providerId !== "string" ||
      !model.providerId.trim() ||
      typeof model.modelId !== "string" ||
      !model.modelId.trim())
  )
    throw httpError(
      400,
      "model must contain providerId and modelId",
      "invalid_body"
    );
  return {
    ...cadence,
    goal,
    criteria: input.criteria?.map((value) => value.trim()),
    maxIterations: input.maxIterations,
    ...(input.acceptMode === "observe"
      ? { acceptMode: "observe" as const }
      : {}),
    ...(input.allowAsk === true ? { allowAsk: true } : {}),
    ...(input.reviewBeforeDone === true ? { reviewBeforeDone: true } : {}),
    ...(model
      ? {
          model: {
            providerId: model.providerId.trim(),
            modelId: model.modelId.trim(),
          },
        }
      : {}),
  };
}

function hostZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
