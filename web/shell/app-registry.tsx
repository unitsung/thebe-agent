import React, { lazy } from "react";
import {
  IconActivity,
  IconBell,
  IconBrain,
  IconCalendarClock,
  IconCheckList,
  IconCloud,
  IconComment,
  IconDownload,
  IconFilm,
  IconFolder,
  IconInbox,
  IconPulse,
  IconPuzzle,
  IconServer,
  IconSetting,
  IconShield,
  IconSparkles,
  IconTerminal,
  IconUserGroup,
  IconWrench,
} from "../semi/index.ts";

export interface AppDescriptor {
  id: string;
  name: string;
  width: number;
  height: number;
  offsetX?: number;
  offsetY?: number;
}

export const APPS: AppDescriptor[] = [
  {
    id: "supervisor",
    name: "主管",
    width: 1040,
    height: 720,
    offsetX: -16,
    offsetY: -6,
  },
  {
    id: "inbox",
    name: "收件箱",
    width: 900,
    height: 680,
    offsetX: 8,
    offsetY: 4,
  },
  { id: "notifications", name: "通知中心", width: 880, height: 640 },
  {
    id: "downloads",
    name: "下载与资源",
    width: 960,
    height: 680,
    offsetX: -12,
    offsetY: 10,
  },
  {
    id: "media",
    name: "影视媒体",
    width: 980,
    height: 680,
    offsetX: 18,
    offsetY: 14,
  },
  {
    id: "cloud",
    name: "网盘服务",
    width: 920,
    height: 660,
    offsetX: 26,
    offsetY: 18,
  },
  { id: "machines", name: "机器与服务", width: 900, height: 640 },
  { id: "plugins", name: "插件中心", width: 920, height: 660 },
  { id: "files", name: "文件与产物", width: 940, height: 660 },
  { id: "terminal", name: "受控终端", width: 900, height: 620 },
  { id: "subagents", name: "子代理", width: 880, height: 640 },
  {
    id: "chat",
    name: "聊天",
    width: 1040,
    height: 700,
    offsetX: -24,
    offsetY: -10,
  },
  {
    id: "tickets",
    name: "工单",
    width: 880,
    height: 640,
    offsetX: 16,
    offsetY: 8,
  },
  {
    id: "skills",
    name: "技能与工具",
    width: 900,
    height: 640,
    offsetX: 32,
    offsetY: 16,
  },
  {
    id: "schedules",
    name: "定时任务",
    width: 880,
    height: 640,
    offsetX: 24,
    offsetY: 12,
  },
  {
    id: "memory",
    name: "记忆",
    width: 780,
    height: 600,
    offsetX: 40,
    offsetY: 18,
  },
  {
    id: "doctor",
    name: "健康检查",
    width: 600,
    height: 480,
    offsetX: 48,
    offsetY: 22,
  },
  {
    id: "audit",
    name: "审计日志",
    width: 900,
    height: 640,
    offsetX: 12,
    offsetY: 20,
  },
  {
    id: "settings",
    name: "设置",
    width: 900,
    height: 640,
    offsetX: 0,
    offsetY: 0,
  },
];

export const APP_IDS = APPS.map((item) => item.id);

export const APP_DESCRIPTIONS: Record<string, string> = {
  supervisor:
    "常驻主管：随时对话、委派工单、跟踪执行，并把需要你的决定带回这里",
  inbox: "统一处理待审批请求与待确认决策",
  notifications: "查看通知历史、任务回执与多渠道推送记录",
  downloads: "下载队列管理与 Prowlarr / CloudSaver / SQMusic 资源搜索",
  media:
    "AutoBangumi 追番、QMediaSync 媒体库同步与 Radarr / Sonarr / Seerr 影视请求",
  cloud: "CloudSaver 网盘资源搜索转存与夸克自动转存任务",
  machines: "监控主机节点状态与自托管容器服务",
  plugins: "管理 NAS 内置能力包（含 PPT Studio、Code Mode）与 Pi 社区扩展",
  files: "浏览 Core 输出产物 (PPT/报告) 与已挂载 NAS 存储目录",
  terminal: "在受控审计策略下执行主机检查与运维命令",
  subagents: "查看并管理后台并行运行的子代理任务",
  chat: "与助手实时对话、语音与文件协作",
  tickets: "管理并跟踪后台持续执行的工单",
  skills: "启用技能说明与外部 MCP 扩展工具",
  schedules: "定时自动巡检与周期任务",
  memory: "查看与管理助手的长期记忆",
  doctor: "检查核心连接、运行状态与隔离安全",
  audit: "审查工具调用、权限决策与系统安全审计记录",
  settings: "通用偏好、桌面程序坞、推送与渠道",
};

const APP_ICONS: Record<string, typeof IconActivity> = {
  supervisor: IconSparkles,
  inbox: IconInbox,
  notifications: IconBell,
  downloads: IconDownload,
  media: IconFilm,
  cloud: IconCloud,
  machines: IconServer,
  plugins: IconPuzzle,
  files: IconFolder,
  terminal: IconTerminal,
  subagents: IconUserGroup,
  chat: IconComment,
  tickets: IconCheckList,
  skills: IconWrench,
  schedules: IconCalendarClock,
  memory: IconBrain,
  doctor: IconPulse,
  audit: IconShield,
  settings: IconSetting,
};

export function AppIcon({ id }: { id: string }): React.JSX.Element {
  const Icon = APP_ICONS[id] ?? IconActivity;
  return (
    <span className="app-icon" data-app={id} aria-hidden="true">
      <Icon size="inherit" strokeWidth={2} />
    </span>
  );
}

const APP_LOADERS = {
  audit: () => import("../apps/Audit.tsx").then((m) => ({ default: m.Audit })),
  chat: () => import("../apps/Chat.tsx").then((m) => ({ default: m.Chat })),
  doctor: () =>
    import("../apps/Doctor.tsx").then((m) => ({ default: m.Doctor })),
  downloads: () =>
    import("../apps/Downloads.tsx").then((m) => ({ default: m.Downloads })),
  files: () => import("../apps/Files.tsx").then((m) => ({ default: m.Files })),
  inbox: () => import("../apps/Inbox.tsx").then((m) => ({ default: m.Inbox })),
  machines: () =>
    import("../apps/Machines.tsx").then((m) => ({ default: m.Machines })),
  media: () =>
    import("../apps/MediaHub.tsx").then((m) => ({ default: m.MediaHub })),
  cloud: () =>
    import("../apps/MediaHub.tsx").then((m) => ({ default: m.MediaHub })),
  memory: () =>
    import("../apps/Memory.tsx").then((m) => ({ default: m.Memory })),
  notifications: () =>
    import("../apps/NotificationManagement.tsx").then((m) => ({
      default: m.NotificationManagement,
    })),
  plugins: () =>
    import("../apps/Plugins.tsx").then((m) => ({ default: m.Plugins })),
  schedules: () =>
    import("../apps/Schedules.tsx").then((m) => ({ default: m.Schedules })),
  settings: () =>
    import("../apps/Settings.tsx").then((m) => ({ default: m.Settings })),
  skills: () =>
    import("../apps/Skills.tsx").then((m) => ({ default: m.Skills })),
  subagents: () =>
    import("../apps/Subagents.tsx").then((m) => ({ default: m.Subagents })),
  supervisor: () =>
    import("../apps/Supervisor.tsx").then((m) => ({ default: m.Supervisor })),
  terminal: () =>
    import("../apps/Terminal.tsx").then((m) => ({ default: m.Terminal })),
  tickets: () =>
    import("../apps/Tickets.tsx").then((m) => ({ default: m.Tickets })),
} as const;

const preloaded = new Set<string>();

/** Warm up a lazy app chunk on pointer hover before the click lands. */
export function preloadApp(id: string): void {
  if (preloaded.has(id)) return;
  const loader = APP_LOADERS[id as keyof typeof APP_LOADERS];
  if (!loader) return;
  preloaded.add(id);
  void loader().catch(() => {
    preloaded.delete(id);
  });
}

export const LazyAudit = lazy(APP_LOADERS.audit);
export const LazyChat = lazy(APP_LOADERS.chat);
export const LazyDoctor = lazy(APP_LOADERS.doctor);
export const LazyDownloads = lazy(APP_LOADERS.downloads);
export const LazyFiles = lazy(APP_LOADERS.files);
export const LazyInbox = lazy(APP_LOADERS.inbox);
export const LazyMachines = lazy(APP_LOADERS.machines);
export const LazyMediaHub = lazy(APP_LOADERS.media);
export const LazyMemory = lazy(APP_LOADERS.memory);
export const LazyNotificationManagement = lazy(APP_LOADERS.notifications);
export const LazyPlugins = lazy(APP_LOADERS.plugins);
export const LazySchedules = lazy(APP_LOADERS.schedules);
export const LazySettings = lazy(APP_LOADERS.settings);
export const LazySkills = lazy(APP_LOADERS.skills);
export const LazySubagents = lazy(APP_LOADERS.subagents);
export const LazySupervisor = lazy(APP_LOADERS.supervisor);
export const LazyTerminal = lazy(APP_LOADERS.terminal);
export const LazyTickets = lazy(APP_LOADERS.tickets);
