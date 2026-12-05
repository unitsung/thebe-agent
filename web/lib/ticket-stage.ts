import type React from "react";
import type { Tag } from "../semi/index.ts";

/** Stage vocabulary shared by the Tickets and Superagent apps. */
export type TicketRecord = Record<string, any>;

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

export interface StageMeta {
  label: string;
  color: TagColorValue;
}

export const STAGE_META: Record<string, StageMeta> = {
  queued: { label: "排队中", color: "grey" },
  running: { label: "进行中", color: "blue" },
  waiting: { label: "等待处理", color: "amber" },
  attention: { label: "需关注", color: "amber" },
  paused: { label: "已暂停", color: "orange" },
  ready: { label: "已完成", color: "green" },
  done: { label: "已完成", color: "green" },
  completed: { label: "已完成", color: "green" },
  blocked: { label: "已阻塞", color: "red" },
  failed: { label: "失败", color: "red" },
  stopped: { label: "已停止", color: "grey" },
  dropped: { label: "已放弃", color: "grey" },
};

export function isActiveStage(stage: string | null | undefined): boolean {
  return (
    typeof stage === "string" &&
    ["queued", "running", "waiting", "attention", "paused", "blocked"].includes(
      stage
    )
  );
}

export function ticketStage(item: TicketRecord): string {
  return item?.stage ?? item?.receipt?.state ?? "queued";
}

export function ticketTitle(item: TicketRecord): string {
  return (
    item?.ticket?.title ??
    item?.ticket?.mandate?.intent ??
    item?.ticket?.id ??
    ""
  );
}

/** The one line that best explains where a Ticket stands now. */
export function ticketSummary(item: TicketRecord): string {
  return (
    item?.receipt?.attention?.question ??
    item?.execution?.currentStep ??
    item?.receipt?.summary ??
    item?.receipt?.report?.summary ??
    item?.receipt?.finalReport ??
    ""
  );
}
