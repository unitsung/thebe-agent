export const pages = [
  ["Overview", "overview", "Workbench", "首页 仪表盘 dashboard home"],
  ["Chat", "chat", "Workbench", "对话 消息 会话 conversations assistant"],
  ["Task center", "tasks", "Workbench", "任务 工单 tickets workers"],
  ["Needs attention", "pending", "Workbench", "审批 收件箱 inbox approvals"],
  [
    "My Agent",
    "agent",
    "Agent",
    "主管 指令 自主 策略 预算 supervisor autonomy",
  ],
  ["Expert center", "experts", "Agent", "专家 子代理 subagents"],
  ["Long-term memory", "memory", "Agent", "长期记忆 偏好 习惯 notes"],
  ["Providers & models", "models", "Agent", "模型 服务商 keys provider api"],
  ["Skills", "skills", "Extensions", "技能 skills.sh"],
  ["Pi plugins", "plugins", "Extensions", "插件 npm extensions"],
  ["MCP", "mcp", "Extensions", "工具 tools"],
  ["ACP", "acp", "Extensions", "编辑器 editor"],
  [
    "Events & rules",
    "events",
    "Automation",
    "事件 规则 自动化 模板 dry run templates triggers",
  ],
  ["Schedules", "schedules", "Automation", "巡检 定时 任务 报表 cron reports"],
  [
    "Notifications",
    "notifications",
    "Automation",
    "渠道 通知 微信 telegram wechat clawbot",
  ],
  ["Files", "files", "Resources", "文件 生成 目录 outputs artifacts"],
  ["Downloads", "downloads", "Resources", "下载 队列 torrents"],
  [
    "Hosts & services",
    "machines",
    "Resources",
    "主机 容器 服务 连接 存储 Docker storage",
  ],
  ["Media lookup", "media", "Resources", "媒体 查询 iOS Emby Jellyfin"],
  ["Usage", "usage", "Analytics", "统计 单价 预算 费用 tokens cost pricing"],
  ["Audit", "audit", "Analytics", "日志 记录 logs events"],
  [
    "System settings",
    "settings",
    "System",
    "密码 安全 目录 workspace password security",
  ],
  [
    "Maintenance & backup",
    "maintenance",
    "System",
    "维护 备份 诊断 迁移 重启 migration restore restart doctor",
  ],
  ["Operations", "operations", "System", "运维 权限 策略 permissions policy"],
  ["App push", "devices", "System", "设备 配对 推送 ios pairing"],
  ["Connectors", "connectors", "System", "连接器 密钥 oauth"],
] as const;

export type AdminSection = (typeof pages)[number][0];
export const groups = [...new Set(pages.map((page) => page[2]))];
export const sectionKey = (value: unknown) =>
  pages.find(([key]) => value === key)?.[0];
export const fromHash = (hash: string) =>
  pages.find(([, slug]) => hash === "#/" + slug)?.[0];
export const toHash = (key: AdminSection) =>
  "#/" + pages.find(([name]) => key === name)![1];

export function validPages(data: unknown): AdminSection[] {
  if (!Array.isArray(data)) return [];
  return [...new Set(data.filter((v): v is AdminSection => !!sectionKey(v)))];
}

export function searchPages(
  query: string,
  t: (label: string) => string,
  priority: AdminSection[]
) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = pages.filter(([key, slug, group, hints]) => {
    const index = [t(key), key, slug, t(group), group, hints]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => index.includes(term));
  });
  const rank = (k: AdminSection) =>
    priority.includes(k) ? priority.indexOf(k) : priority.length;
  return matches.sort((a, b) => rank(a[0]) - rank(b[0]));
}
