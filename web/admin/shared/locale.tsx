import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { LocaleProvider } from "@douyinfe/semi-ui-19";
import zhCN from "@douyinfe/semi-ui-19/lib/es/locale/source/zh_CN";
import enUS from "@douyinfe/semi-ui-19/lib/es/locale/source/en_US";

export type AdminLanguage = "zh-CN" | "en-US";

const chinese: Record<string, string> = {
  "Sign-in method": "登录方式",
  Account: "账号登录",
  Username: "账号",
  Password: "密码",
  "Access key": "访问密钥",
  "For the initial admin password, open this file in the Thebe configuration directory.":
    "首次登录请在 Thebe 配置目录中查看 admin 初始密码",
  "Set a new password": "设置新密码",
  "Change the initial admin password to continue. Use at least 15 characters.":
    "首次登录需更改 admin 的初始密码。新密码至少 15 个字符。",
  "New password": "新密码",
  "Confirm password": "确认新密码",
  "Choose a different password": "新密码不能与初始密码相同。",
  "Passwords do not match": "两次输入的密码不一致。",
  "Save and sign in": "保存并登录",
  "Back to sign in": "返回登录",
  "Use a full-access key. It stays in this page session.":
    "请使用拥有完整权限的访问密钥。密钥仅在当前页面会话中保留。",
  "HTTP sends credentials without encryption. Use HTTPS on shared networks.":
    "HTTP 会明文传输凭据。请仅在可信局域网登录，其他网络请用 HTTPS。",
  "Invalid username or password":
    "账号或密码错误。忘记密码可用所有者密钥登录后重设。",
  "Try again in a minute": "尝试过于频繁，请稍后再试。",
  "Use at least 15 characters": "密码至少需要 15 个字符。",
  Operations: "运维设置",
  Audit: "审计日志",
  "Start maintenance": "开启维护",
  "End maintenance": "结束维护",
  "Resume writes?": "恢复写入？",
  "Pause writes before maintenance?": "维护前暂停写入？",
  "Writes resumed.": "已恢复写入。",
  "Maintenance started.": "已开启维护模式。",
  "Background budget": "后台 Token 预算",
  "Eval policy": "事件评估策略",
  "Agent defaults": "Agent 默认设置",
  "Default permissions": "默认权限",
  Saved: "已保存",
  Save: "保存",
  "Bypass permissions?": "确认绕过权限检查？",
  "New sessions can run commands without approval, command guards or sandbox protection.":
    "新会话可直接执行命令，无需审批，也不受命令防护或沙箱保护。",
  "Enable bypass": "确认绕过",
  "Budget exhausted. Automatic work is paused.": "预算已耗尽，自动任务已暂停。",
  "Remaining tokens": "剩余 Token",
  Resets: "重置时间",
  "Daily tokens (0 pauses automatic work)": "每日 Token 上限（0 暂停自动任务）",
  "Alert ratios (comma separated, up to 1)": "提醒比例（逗号分隔，最大为 1）",
  "Evaluation mode": "评估模式",
  Off: "关闭",

  "Automatic mode can start work. Clear a rule to remove it.":
    "自动模式可发起任务。清空规则内容即可删除该规则。",
  Rule: "规则",
  "Add rule": "添加规则",
  "Permission mode": "权限模式",
  "Plan only": "只读计划",
  "Ask each time": "逐次确认",
  "Allow edits": "允许编辑",
  "Bypass permissions": "绕过权限检查",
  "Active runtime": "当前运行时",
  "THEBE_RUNTIME overrides the saved runtime.":
    "环境变量 THEBE_RUNTIME 优先于保存的运行时。",
  "Compact context automatically": "自动压缩上下文",
  "Summarize automatically": "自动生成摘要",
  "Enable sandbox": "启用沙箱",
  "Enter a non-negative integer.": "请输入非负整数。",
  "Each threshold must be greater than 0 and at most 1.":
    "每个提醒比例必须大于 0 且不超过 1。",
  "Use up to 20 rules of 500 characters each.":
    "最多 20 条规则，每条不超过 500 个字符。",
  "Invalid mode": "无效模式",
  Identity: "调用方身份",
  Method: "方法",
  Result: "结果",
  ok: "成功",
  denied: "已拒绝",
  error: "出错",
  Filter: "筛选",
  Time: "时间",
  Summary: "摘要",
  Previous: "上一页",
  Next: "下一页",
  configured: "已配置",
  read: "只读",
  confirm: "需要确认",
  admin: "管理员",
  project: "项目",
  global: "全局",
  builtin: "内置",
  pending: "待处理",
  complete: "已完成",
  Repeat: "重复方式",
  Once: "单次",
  Interval: "固定间隔",
  "Maximum iterations must be a positive integer.":
    "最大执行轮数必须为正整数。",
  "Enter a valid first run time.": "请填写有效的首次运行时间。",
  "Choose either cron or an interval.": "Cron 和间隔只能选择一种。",
  "Enter a cron expression.": "请填写 Cron 表达式。",
  "Enter a repeat interval.": "请填写重复间隔。",
  "Interval must be an integer from 5 to 525600.":
    "间隔必须为 5 至 525600 之间的整数。",
  "Copy code": "复制配对码",
  Copied: "已复制",
  "Copy manually": "请手动复制",
  Issuer: "签发方",
  Resource: "资源地址",
  "Invalid pairing code": "配对码无效或已过期",
  Restarting: "重启中",
  "Push failures": "推送连续失败次数",
  "Waiting for the host to restart Thebe. Refresh to reconnect.":
    "正在等待宿主机重启 Thebe，请刷新以重新连接。",
  "Thebe is restarting. Refresh to reconnect.":
    "Thebe 正在重启，请刷新以重新连接。",
  "Session expired. Sign in again.": "会话已失效，请重新登录。",
  "Maintenance mode. Writes are paused.": "维护模式已开启，写入已暂停。",
  "Saved, but some data could not be refreshed.":
    "已保存，但部分数据未能刷新。",
  "HTTP sends your token without encryption. Use HTTPS on shared networks.":
    "HTTP 会明文传输令牌。在共享网络上请使用 HTTPS。",
  "Switch language": "切换语言",
  Administration: "管理控制台",
  Overview: "运行概览",
  Usage: "用量统计",
  "Chat and background work, grouped by UTC day.":
    "按 UTC 日期统计对话和后台任务的模型用量。",
  "Date range": "统计周期",
  Today: "今天",
  "Last 7 days": "近 7 天",
  "Last 30 days": "近 30 天",
  "Total tokens": "Token 总量",
  "Metered runs": "计量次数",
  "Cache hit rate": "缓存命中率",
  "Estimated cost": "预估费用",
  "Daily usage": "每日用量",
  "Uncached input": "未缓存输入",
  Output: "输出",
  "Cache read": "缓存读取",
  "Cache write": "缓存写入",
  "Usage by model": "模型用量",
  Model: "模型",
  "No usage recorded in this period.": "此时段暂无用量记录。",
  "Only runs that report tokens are counted. Cost estimates exclude unpriced usage.":
    "仅统计运行时上报的 Token，预估费用不含未提供价格的用量。",
  "Usage data is unavailable.": "无法获取用量数据。",
  Retry: "重试",
  Schedules: "定时任务",
  Skills: "技能",
  MCP: "MCP 服务",
  "App push": "App 配对与推送",
  Connectors: "外部连接器",
  Connected: "已连接",
  Refresh: "刷新状态",
  "Loading…": "加载中…",
  "Some data could not be loaded": "部分数据加载失败",
  "Sign out": "退出登录",
  "Last updated": "最近更新",
  "Not refreshed yet": "尚未刷新",
  "Sign in": "登录",
  "Monitor and manage connected services.": "查看并管理已连接的服务。",
  "Thebe version": "Thebe 版本",
  Runtime: "运行时",
  "OAuth connector": "OAuth 连接器",
  Active: "运行中",
  Quiesced: "已暂停",
  Unavailable: "不可用",
  Enabled: "已启用",
  Disabled: "已停用",
  Paused: "已暂停",
  "Server administration": "服务器管理",
  "Manage runtime configuration, scheduled tasks, and extensions.":
    "管理运行状态、定时任务和扩展服务。",
  "Enabled schedules": "已启用定时任务",
  "Enabled skills": "已启用技能",
  "Enabled MCP servers": "已启用 MCP 服务",
  "Paired App devices": "已配对 App 设备",
  "Quick actions": "快捷入口",
  "Review scheduled work, integrations, and device pairing.":
    "快速查看任务、扩展连接和设备配对状态。",
  "View schedules": "查看定时任务",
  "Manage skills": "管理技能",
  "Check MCP services": "检查 MCP 服务",
  "Pair an App device": "配对 App 设备",
  "Deployment diagnostics": "部署诊断",
  "Values are returned by the server’s redacted security endpoint.":
    "以下信息由服务器安全接口脱敏后提供。",
  "Restart Thebe": "重启 Thebe",
  "Restart Thebe now? Active requests will drain first.":
    "现在重启 Thebe？系统会先处理完正在执行的请求。",
  "Administration actions are authenticated by the server. Keep this page on a trusted network.":
    "管理操作由服务器鉴权，请仅在可信网络中使用此页面。",
  "Manage recurring and one time jobs.": "管理周期任务和一次性任务。",
  "New schedule": "新建任务",
  Name: "名称",
  State: "状态",
  "Last attempt / status": "上次执行",
  "Next run": "下次执行",
  Actions: "操作",
  Edit: "编辑",
  Pause: "暂停",
  Resume: "恢复",
  "Run now": "立即运行",
  Delete: "删除",
  "Schedule saved": "任务已保存",
  "Schedule paused": "任务已暂停",
  "Schedule resumed": "任务已恢复",
  "Run requested": "已提交运行请求",
  "Schedule deleted": "任务已删除",
  "No schedules yet.": "还没有定时任务。",
  "Edit schedule": "编辑定时任务",
  Goal: "目标",
  "Acceptance criteria, one per line": "验收条件（每行一项）",
  "First run": "首次运行时间",
  "Repeat interval in minutes": "重复间隔（分钟）",
  "Cron schedule": "Cron 表达式",
  "Time zone": "时区",
  "Maximum iterations": "最大执行轮数",
  "Run mode": "运行模式",
  Automatic: "自动执行",
  "Observe only": "仅观察",
  "Allow the worker to ask a question": "允许任务执行者提出问题",
  "Require review before completion": "完成前需要人工审核",
  Cancel: "取消",
  "Save schedule": "保存任务",
  "Built in skills are read only. Only editable skills can be changed or removed.":
    "内置技能为只读。仅可修改或删除可编辑技能。",
  "Import skill": "导入技能",
  "Import SKILL.md": "导入 SKILL.md",
  "Skill imported": "技能已导入",
  "Skill saved": "技能已保存",
  "Save skill": "保存技能",
  Scope: "范围",
  "Skill disabled": "技能已停用",
  "Skill enabled": "技能已启用",
  Disable: "停用",
  Enable: "启用",
  Remove: "移除",
  "Skill removed": "技能已移除",
  "No skills found.": "没有找到 Skill。",
  "Add MCP server": "添加 MCP 服务",
  Server: "服务",
  Connection: "连接状态",
  "Discovered tools": "发现的工具",
  "MCP server enabled": "MCP 服务已启用",
  "MCP server disabled": "MCP 服务已停用",
  "Test connection": "测试连接",
  "Connection test completed": "连接测试已完成",
  "MCP server removed": "MCP 服务已移除",
  "Remove MCP server?": "确认移除此 MCP 服务？",
  "Configured by environment": "由环境变量配置",
  "Connection checks": "连接检查",
  "Available tools": "可用工具清单",
  "Tool names and permission metadata only. The public Web page does not execute tools.":
    "这里只显示工具名称和权限信息，不会执行工具。",
  "No paired devices.": "尚无已配对设备。",
  "Open this page over HTTPS and keep the App signed in to Thebe while scanning. The App confirms the server fingerprint.":
    "请通过 HTTPS 打开此页面，并确保 App 已登录 Thebe 后再扫码。App 会校验服务器指纹。",
  "Create five minute pairing QR": "生成 5 分钟有效的配对二维码",
  "Pairing invitations are unavailable on this server.":
    "此服务器暂无法生成配对邀请。",
  "Use the server’s HTTPS address to create a pairing invitation.":
    "请使用服务器的 HTTPS 地址生成配对邀请。",
  "Pairing QR ready": "配对二维码已生成",
  "App pairing QR code": "App 配对二维码",
  "Relay status": "推送中继状态",
  Device: "设备",
  "No categories": "未订阅分类",
  "Registered with Relay": "已注册到中继服务",
  "Registration pending": "等待注册",
  "Test push": "发送测试推送",
  "Test push queued. Device receipt is unconfirmed.":
    "已提交测试推送，尚未确认设备是否收到。",
  Revoke: "撤销",
  "Revoke this device pairing?": "确认撤销此设备配对？",
  "Device revocation requested": "已提交设备撤销请求",
  "External connector pairing": "外部连接器配对",
  "Issue a one time code for the configured HTTPS OAuth issuer.":
    "为已配置的 HTTPS OAuth 服务签发一次性配对码。",
  "Issue pairing code": "生成配对码",
  "OAuth issuer is not configured for this server.":
    "此服务器尚未配置 OAuth 服务地址。",
  Connector: "连接器",
  Scopes: "授权范围",
  Expires: "过期时间",
  "One time pairing code issued": "一次性配对码已生成",
  "No active connector grants.": "暂无有效连接器授权。",
  "Revoke this connector grant?": "确认撤销此连接器授权？",
  "Connector revoked": "连接器授权已撤销",
  "No matching items": "没有匹配的项目",
  "All statuses": "全部状态",
  "Filter by status": "按状态筛选",
  Total: "总数",
  "Request failed": "请求失败",
  "Operation complete": "操作完成",
  Skill: "技能",
  "With errors": "有错误",
  Dispatching: "正在派发",
  "Dispatch failed or skipped": "派发失败或已跳过",
  Requested: "已提交",
  "Not run": "尚未运行",
  "Delete schedule?": "确认删除此任务？",
  "Search server or tool": "搜索服务或工具",
  "Search devices": "搜索设备",
  "Search connectors or scopes": "搜索连接器或授权范围",
  "Search schedules": "搜索定时任务",
  "Search skills": "搜索技能",
  "MCP server added. Enable it to connect.":
    "已添加 MCP 服务，请手动启用以建立连接。",
  "Server name": "服务名称",
  "Server URL": "服务地址",
  Description: "描述",
  "Tools confirmed read only, one per line": "确认只读的工具名称（每行一项）",
  "Add server": "添加服务",
  "Server credentials and environment managed entries are not shown here. Writes still follow server permissions and approval policy.":
    "此处不会展示服务凭据或环境变量管理的条目。变更仍受服务器权限和审批策略约束。",
  servers: "个服务",
  tools: "个工具",
  "Review server availability and discovered tools.":
    "查看服务连接状态和已发现的工具。",
  Configured: "已配置",
  Online: "在线",
  Unauthorized: "未授权",
  Offline: "离线",
  "No schema": "无工具定义",
  Failed: "失败",
  "Not tested": "尚未测试",
  "Connection test status is unavailable.": "无法读取连接测试状态。",
  "Tools unavailable": "工具列表不可用",
  "No matching tools": "没有匹配的工具",
  "Push capabilities could not be loaded.": "无法读取推送能力。",
  "Test push is unavailable on this server.": "此服务器不支持测试推送。",
  Checked: "检查时间",
  "capabilities discovered": "项能力已发现",
  "No MCP servers configured.": "尚未配置 MCP 服务。",
  "Add an MCP server to run a connection check.":
    "添加 MCP 服务后即可执行连接检查。",
  "No tools discovered yet.": "尚未发现工具。",
  "Review paired devices and test push delivery.": "查看已配对设备并测试推送。",
  active: "台有效设备",
  Revocation: "撤销状态",
  "The server did not return a pairing invitation": "服务器未返回配对邀请",
  "Review active OAuth grants and their permission scopes.":
    "查看有效 OAuth 授权及其权限范围。",
  "One time pairing code": "一次性配对码",
  "Could not load skill content": "无法读取 技能内容",
  "Unable to open skill": "无法打开 Skill",
  "Edit skill instructions and metadata.": "编辑 Skill 的说明和元数据。",
  "Skill content": "技能内容",
  "Remove skill?": "确认移除此 Skill？",
};

type LocaleContextValue = {
  language: AdminLanguage;
  setLanguage: (language: AdminLanguage) => void;
  t: (copy: string) => string;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function AdminLocaleProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<AdminLanguage>(() => {
    if (typeof window === "undefined") return "zh-CN";
    const fallback = window.navigator?.language?.toLowerCase().startsWith("en")
      ? "en-US"
      : "zh-CN";
    try {
      const saved = window.localStorage.getItem("thebe-admin-language");
      return saved === "en-US" || saved === "zh-CN" ? saved : fallback;
    } catch {
      return fallback;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("thebe-admin-language", language);
    } catch {
      // Private browsing may deny storage. Keep the selection in memory.
    }
    document.documentElement.lang = language;
    document.title =
      language === "zh-CN" ? "Thebe 管理台" : "Thebe administration";
  }, [language]);

  const value = useMemo(
    () => ({
      language,
      setLanguage,
      t: (copy: string) =>
        language === "zh-CN" ? (chinese[copy] ?? copy) : copy,
    }),
    [language]
  );

  return (
    <LocaleProvider locale={language === "zh-CN" ? zhCN : enUS}>
      <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
    </LocaleProvider>
  );
}

export function useAdminLocale(): LocaleContextValue {
  const locale = useContext(LocaleContext);
  if (!locale)
    throw new Error("useAdminLocale must be used within its provider");
  return locale;
}
