import { useAdminLocale } from "../../shared/locale.tsx";
import type { Action, Kind } from "./catalog.ts";

const kinds = {
  ticket: ["工单", "Ticket"],
  schedule: ["计划", "Schedule"],
  inspection: ["巡检", "Inspection"],
  worker: ["子代理", "Subagent"],
  background: ["后台任务", "Background task"],
} satisfies Record<Kind, string[]>;
const actions = {
  pause: ["暂停", "Pause"],
  resume: ["恢复", "Resume"],
  stop: ["停止", "Stop"],
  cancel: ["取消执行", "Cancel run"],
  run: ["立即运行", "Run now"],
  retry: ["重试", "Retry"],
  note: ["添加指导", "Add guidance"],
  answer: ["提交答复", "Send answer"],
  accept: ["接受结果", "Accept result"],
  reject: ["拒绝结果", "Reject result"],
  allowPlacement: ["允许放置文件", "Allow placement"],
  denyPlacement: ["拒绝放置文件", "Deny placement"],
} satisfies Record<Action, string[]>;
const stages: Record<string, string> = {
  queued: "排队中",
  running: "进行中",
  attention: "待处理",
  unassigned: "未指派",
  blocked: "已阻塞",
  scheduled: "已计划",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  paused: "已暂停",
  stopped: "已停止",
  pending: "待处理",
  verified: "已验证",
  uncertain: "结果未知",
  denied: "已拒绝",
  dispatching: "正在派发",
  waiting: "等待中",
  ended: "已结束",
  ready: "已就绪",
  host_restarted: "主机已重启",
  ticket_started: "开始执行",
  ticket_iteration: "执行轮次",
  ticket_reviewed: "验收",
  ticket_status: "状态更新",
  ticket_watchdog: "监测",
  ticket_subagent_update: "子代理更新",
  ticket_completed: "执行结束",
  status: "状态",
  approval: "审批",
  tool: "工具",
  response: "回复",
  error: "错误",
};
export function useTaskLabels() {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const copy = (cn: string, en: string) => (zh ? cn : en);
  const stage = (key: string) =>
    zh && Object.hasOwn(stages, key) ? stages[key]! : key.replaceAll("_", " ");
  return {
    language,
    t,
    copy,
    stage,
    kind: (key: Kind) => kinds[key][zh ? 0 : 1]!,
    action: (key: Action) => actions[key][zh ? 0 : 1]!,
  };
}
export function group(stage: string) {
  if (
    ["attention", "failed", "blocked", "interrupted", "unassigned"].includes(
      stage
    )
  )
    return "attention";
  if (["completed", "cancelled", "stopped"].includes(stage)) return "done";
  return "active";
}
export function stageColor(stage: string) {
  if (stage === "completed" || stage === "verified") return "green";
  if (stage === "failed" || stage === "blocked") return "red";
  if (stage === "attention" || stage === "paused") return "orange";
  if (stage === "running") return "blue";
  return "grey";
}
