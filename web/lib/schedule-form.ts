import { translate } from "../i18n/index.ts";
import type { ModelRef } from "./agent-client.ts";

export interface ScheduleRecord {
  title?: string;
  goal?: string;
  criteria?: string[];
  startAt?: string;
  cron?: string;
  intervalMinutes?: number;
  timeZone?: string;
  acceptMode?: string;
  allowAsk?: boolean;
  reviewBeforeDone?: boolean;
  maxIterations?: number;
  model?: ModelRef;
}

export interface ScheduleForm {
  title: string;
  goal: string;
  criteriaText: string;
  startAt: Date;
  mode: "cron" | "interval" | "once";
  intervalMinutes: string;
  cron: string;
  timeZone: string;
  acceptMode: "observe" | "auto";
  allowAsk: boolean;
  reviewBeforeDone: boolean;
  maxIterations: string;
  model?: ModelRef;
}

export interface ScheduleInput {
  title: string;
  goal: string;
  startAt: string;
  acceptMode: "observe" | "auto";
  allowAsk: boolean;
  reviewBeforeDone: boolean;
  model?: ModelRef;
  criteria?: string[];
  maxIterations?: number;
  intervalMinutes?: number;
  cron?: string;
  timeZone?: string;
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formFromSchedule(schedule: ScheduleRecord): ScheduleForm {
  return {
    title: schedule.title ?? "",
    goal: schedule.goal ?? "",
    criteriaText: (schedule.criteria ?? []).join("\n"),
    startAt: parseDate(schedule.startAt) ?? new Date(),
    mode: schedule.cron
      ? "cron"
      : schedule.intervalMinutes
        ? "interval"
        : "once",
    intervalMinutes: String(schedule.intervalMinutes ?? 1440),
    cron: schedule.cron ?? "",
    timeZone:
      schedule.timeZone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "",
    acceptMode: schedule.acceptMode === "observe" ? "observe" : "auto",
    allowAsk: Boolean(schedule.allowAsk),
    reviewBeforeDone: Boolean(schedule.reviewBeforeDone),
    maxIterations: String(schedule.maxIterations ?? 8),
    model: schedule.model,
  };
}

export function buildInput(form: ScheduleForm): {
  input: ScheduleInput;
  errors: string[];
} {
  const errors: string[] = [];
  const title = form.title.trim();
  const goal = form.goal.trim();
  if (!title) errors.push(translate("请填写任务名称"));
  if (!goal) errors.push(translate("请填写目标"));
  if (!form.startAt) errors.push(translate("请选择开始时间"));
  const input: ScheduleInput = {
    title,
    goal,
    startAt: form.startAt ? form.startAt.toISOString() : "",
    acceptMode: form.acceptMode,
    allowAsk: form.allowAsk,
    reviewBeforeDone: form.reviewBeforeDone,
    ...(form.model ? { model: form.model } : {}),
  };
  const criteria = form.criteriaText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (criteria.length > 0) input.criteria = criteria;
  const maxIterations = Number(form.maxIterations);
  if (
    form.maxIterations.trim() &&
    (!Number.isInteger(maxIterations) || maxIterations < 1)
  ) {
    errors.push(translate("最大迭代次数需为正整数"));
  } else if (form.maxIterations.trim()) {
    input.maxIterations = maxIterations;
  }
  if (form.mode === "interval") {
    const minutes = Number(form.intervalMinutes);
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 525_600) {
      errors.push(translate("间隔需在 5 到 525600 分钟之间"));
    } else {
      input.intervalMinutes = minutes;
    }
  }
  if (form.mode === "cron") {
    const cron = form.cron.trim();
    if (!cron) {
      errors.push(translate("请填写 Cron 表达式"));
    } else {
      input.cron = cron;
      if (form.timeZone.trim()) input.timeZone = form.timeZone.trim();
    }
  }
  return { input, errors };
}
