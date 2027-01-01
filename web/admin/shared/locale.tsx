import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { LocaleProvider } from "@douyinfe/semi-ui-19";
import zhCN from "@douyinfe/semi-ui-19/lib/es/locale/source/zh_CN";
import enUS from "@douyinfe/semi-ui-19/lib/es/locale/source/en_US";

export type AdminLanguage = "zh-CN" | "en-US";

const chinese: Record<string, string> = {
  Workbench: "工作台",
  Agent: "智能体",
  Extensions: "能力扩展",
  Automation: "自动化",
  Analytics: "数据分析",
  System: "系统",
  "Setup guide": "使用引导",
  "Start setup": "开始设置",
  "Skip guide": "跳过引导",
  "Show shortcuts": "查看快捷操作",
  Finish: "完成",
  Continue: "继续",
  "Welcome to Thebe": "欢迎使用 Thebe",
  "Set up your workbench": "设置工作台",
  "Use the settings pages directly. Continue when ready or return later.":
    "接下来将在实际设置页面中操作。每步完成后点继续，也可以稍后从顶栏重新打开引导。",
  "Check your server paths, connect a model and pair devices. You can reopen this guide from the header.":
    "核对服务器目录、连接模型、配对手机。可随时从顶栏重新打开引导。",
  "Confirm that the workspace and output paths point to your server storage.":
    "请在服务器目录中核对工作区和生成文件的存储路径。",
  "Choose a provider, save its configuration and test a model. The test may incur charges.":
    "选择服务商，保存配置并测试模型。测试可能产生费用。",
  "Optionally pair your phone or skip this step.":
    "按需配对手机，也可以跳过这一步。",
  "Search workbench": "搜索工作台",
  "Conversation search unavailable": "暂时无法搜索会话",
  "Search pages, settings and chats": "搜索页面、设置和会话",
  "Add favorite": "收藏页面",
  "Remove favorite": "取消收藏",
  "Expand navigation": "展开导航",
  "Collapse navigation": "收起导航",
  "Open navigation": "打开导航",
  "Press Ctrl K or ⌘ K to find a page from anywhere.":
    "按 Ctrl K 或 ⌘ K，随时搜索并打开页面。",
  "Star a page to move it to the top of search.":
    "收藏常用页面后，它会排在搜索结果顶部。",
  "Quote message": "引用消息",
  "Tool steps": "工具步骤",
  Running: "执行中",
  Completed: "已完成",
  "Time observed in this browser": "此浏览器观测到的耗时",
  "Server already exists.": "服务名称已存在",
  Appearance: "外观",
  "Light theme": "浅色模式",
  "Dark theme": "深色模式",
  "System theme": "跟随系统",
  "Token mix": "Token 构成",
  "Needs attention": "待我处理",
  "Task center": "任务中心",
  "My Agent": "我的 Agent",
  "Expert center": "专家中心",
  "Long-term memory": "长期记忆",
  "Operations reports": "运维报表",
  "Send operation totals at 00:00 UTC daily or on Mondays. Quiet hours apply.":
    "每天或每周一 UTC 00:00 发送运维统计，遵守免打扰时段。",
  "Reports require normal priority and the completed category.":
    "报表需要接收普通优先级的完成类通知。",
  "Daily report": "日报",
  "Weekly report": "周报",
  "Next period": "下一周期",
  "Operations report unavailable": "运维报表暂时不可用",
  "Audit logging is disabled": "审计日志未启用",
  "No retained audit data": "暂无可用审计记录",
  "Incomplete history. Missing records can lower totals.":
    "历史记录不完整，统计结果可能偏低。",
  "Retained from": "记录起始日",
  "Skipped entries": "跳过的记录",
  Measure: "指标",
  "Selected period": "所选周期",
  "Prior matching interval": "上期同期",
  "Inspection runs": "巡检次数",
  "Passed checks": "巡检通过",
  "Inconclusive checks": "结果不确定",
  "Repair attempts": "修复次数",
  "Failed repairs": "修复失败",
  "Declined actions": "已拒绝操作",
  "Anomalies across seven periods": "七个周期的异常数",
  "A dash means no inspections were recorded. Repeated findings count each time.":
    "横线表示没有巡检记录。重复发现的异常按次累计。",
  "Read only. Use the original approval screen for each decision.":
    "这里只读展示待处理事项，请前往原审批界面逐项处理。",
  "No pending items in the available sources.": "可用来源中暂无待处理事项。",
  "This item is no longer pending.": "该事项已不在待办列表中。",
  "Showing recent items only": "仅显示近期事项",
  "min waiting": "分钟等待时间",
  "View latest": "查看最新状态",
  Related: "关联事项",
  Diagnosis: "诊断审批",
  "Tool permission": "工具授权",
  "MCP write": "MCP 写入",
  Decision: "决策",
  Restart: "重启",
  "High risk": "高风险",
  Permission: "授权",
  Write: "写入",
  unassigned: "待分配",
  attention: "待处理",
  blocked: "受阻",
  failed: "失败",
  "Container health": "容器健康",
  "Download queue": "下载队列",
  "Free disk space": "磁盘可用空间",
  "All checks passed": "全部检查通过",
  "Anomalies found": "发现异常",
  "Connection changed": "连接已变更",
  "Too few resources": "检查对象不足",
  "Partial queue only": "仅检查了部分队列",
  "Access denied": "没有权限",
  "Incompatible response": "返回格式不兼容",
  "Low space under observation": "空间偏低，继续观察",
  "Capacity unavailable": "无法确定容量",
  "Check the mount": "请检查挂载是否发生变化",
  "Inspection details": "巡检详情",
  "Incident history": "故障历史",
  "Incident history unavailable": "无法加载故障历史",
  "No recent incidents": "近期无故障记录",
  "Recheck incident": "复查故障",
  "Recheck result": "复查结果",
  "Incident still active": "故障仍在持续",
  "Recovery confirmed": "已确认恢复",
  "Recovery unverified": "尚未确认恢复",
  Opened: "发生时间",
  "Recovered at": "恢复时间",
  "Initial diagnosis": "初步诊断",
  "The container is dead. Check runtime events and storage.":
    "容器已失效。请检查运行时事件和存储状态。",
  "The container is restarting. Check its exit code and restart policy.":
    "容器正在重启。请检查退出码和重启策略。",
  "The container exited. Review its exit code and recent logs.":
    "容器已退出。请查看退出码和近期日志。",
  "Logs suggest memory pressure. Check memory limits and host usage.":
    "日志提示内存紧张。请检查内存限制和主机使用量。",
  "Logs suggest a disk space problem. Check free space on mounted volumes.":
    "日志提示磁盘空间可能不足。请检查挂载卷的可用空间。",
  "The health check failed. Review probe output and dependencies.":
    "健康检查失败。请查看探针输出和依赖服务状态。",
  "The container is paused. Check for planned maintenance.":
    "容器已暂停。请确认是否正在维护。",
  "The container is running with errors. Review recent logs.":
    "容器运行时出现错误。请查看近期日志。",
  "Free space is low. Check disk usage and the recovery threshold.":
    "可用空间不足。请检查磁盘用量和恢复阈值。",
  "The download failed. Review the error in the download client.":
    "下载失败。请在下载客户端查看错误详情。",
  "The download has stalled. Check the source and network connection.":
    "下载没有进展。请检查下载源和网络连接。",
  "Refresh history": "刷新故障历史",
  "Request restart approval": "申请重启审批",
  Container: "容器",
  "Core will check the container again. A restart requires approval on your device.":
    "Core 将重新检查容器。重启前需在设备上审批。",
  "Send request": "发送申请",
  "Request start approval": "申请启动容器",
  "Start request recorded": "启动申请已记录",
  "Core will check the stopped container again. Starting it requires device approval.":
    "Core 将重新检查已停止的容器。启动前需在设备上审批。",
  "Start approval": "启动审批",
  "Start succeeded": "启动成功",
  "Start declined": "启动申请已拒绝",
  "Start failed": "启动失败",
  "Start verification failed": "启动验证失败",
  "Outcome unknown. Check the container before taking further action.":
    "结果未知。请先核实容器状态，再决定后续操作。",
  "Potential cause": "可能原因",
  "affected resources": "个受影响资源",
  "Nearby storage incident within 15 minutes": "前后 15 分钟内的存储故障工单",
  "Possible memory pressure. Check host memory and container limits.":
    "可能存在内存压力，请检查主机内存和容器限额。",
  "Possible storage pressure. Check whether affected services share a volume.":
    "可能存在存储压力，请核实受影响的服务是否共用存储卷。",
  "Multiple health probes failed. Check shared dependencies.":
    "多个健康探针失败，请检查共用的依赖服务。",
  "Several containers exited together. Check runtime events and maintenance.":
    "多个容器同时退出，请检查运行时事件和维护记录。",
  "Restart approval unavailable. Check the latest incident and pending approvals.":
    "暂时无法申请重启。请核对最新故障和待审批事项。",
  "Could not confirm the request. Refresh history before trying again.":
    "无法确认申请结果，请刷新故障历史后再试。",
  "Restart request recorded": "已记录重启申请",
  "Restart approval": "重启审批",
  "Awaiting device approval": "等待设备审批",
  "Restart succeeded": "重启成功",
  "Restart declined": "重启申请被拒绝",
  "Restart failed": "重启失败",
  "Container service unavailable": "容器服务不可用",
  "Restart verification failed": "重启验证失败",
  "Recheck the incident to verify recovery.": "请复查故障，确认是否恢复。",
  "Resources checked": "检查对象数",
  Anomalies: "异常数",
  "Incomplete coverage": "覆盖不完整",
  "Low readings": "连续偏低次数",
  Ticket: "工单",
  Passed: "通过",
  "Review required": "需要复核",
  "Recent audit": "最近审计记录",
  "Latest records": "最近记录",
  "Month to date": "本月预估",
  "Spending and runs": "费用与调用趋势",
  "No recent entries": "暂无近期记录",
  "Refresh the connection and select it again": "请刷新连接并重新选择实例",
  "Inspection conflict. Refresh and review the plan.":
    "巡检状态冲突，请刷新后核对计划。",
  "Read-only inspections": "只读巡检",
  Refresh: "刷新",
  "No model is used. Manual checks can open tickets and send alerts.":
    "巡检不调用模型。手动执行也可能创建工单并发送通知。",
  "Inspection list unavailable": "无法加载巡检列表",
  "Instance list unavailable": "无法加载实例",
  "Configure a supported instance first": "请先配置支持巡检的实例",
  "Add inspection": "添加巡检",
  "Inspection saved": "巡检已保存",
  Title: "标题",
  Instance: "实例",
  "Choose a configured instance": "选择已配置的实例",
  "Interval in minutes": "间隔（分钟）",
  "Alert below %": "低于此比例告警（%）",
  "Recover at %": "达到此比例恢复（%）",
  "Consecutive checks": "连续命中次数",
  "Minimum checked": "最少检查数",
  "First check in five minutes": "五分钟后首次执行",
  "No inspections yet": "还没有巡检计划",
  Quarantined: "已隔离",
  "Not checked": "尚未检查",
  "Repair the connection, edit and save, then run once before resuming.":
    "修复连接并编辑保存，手动复查后再启用。",
  "Inspection completed": "巡检完成",
  "Retry schedules": "重新加载普通计划",
  "Recovery must be above the alert threshold": "恢复阈值必须高于告警阈值",
  unhealthy: "不健康",
  non_running: "未运行",
  starting: "启动中",
  missing_health: "缺少健康状态",
  errored: "出错",
  no_progress: "无进度",
  low_space: "空间不足",
  "Sign-in method": "登录方式",
  Account: "账号登录",
  Username: "账号",
  Password: "密码",
  "Access key": "访问密钥",
  "For the initial admin password, open this file in the Thebe configuration directory.":
    "首次登录请在 Thebe 配置目录中查看 admin 初始密码",
  "Set a new password": "设置新密码",
  "Change the initial admin password to continue. Use at least 8 characters.":
    "首次登录需更改 admin 的初始密码。新密码至少 8 个字符。",
  "New password": "新密码",
  "Confirm password": "确认新密码",
  "Choose a different password": "新密码不能与原密码相同。",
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
  "Use at least 8 characters": "密码至少需要 8 个字符。",
  Operations: "运维设置",
  "Maintenance & backup": "维护与备份",
  "Restart verified.": "已确认新进程就绪。",
  "Unable to verify the restart.": "暂时无法确认新进程就绪。",
  "Check again": "重新检查",
  "Waiting for the host to restart Thebe.": "等待宿主机重新启动 Thebe。",
  "Verifying restart…": "正在确认新进程就绪…",
  "System settings": "系统设置",
  "Web account": "网页账号",
  "Change password": "修改密码",
  "Current password": "当前密码",
  "Incorrect current password": "当前密码不正确。",
  "Password changed. Sign in again.": "密码已修改，请重新登录。",
  "Changing your password signs out all Web sessions.":
    "修改密码后，所有网页会话都需要重新登录。",
  Audit: "审计日志",
  Duration: "耗时",
  "Event source": "事件来源",
  "Response size": "响应大小",
  "Redaction applied": "已执行脱敏",
  "Session ID": "会话 ID",
  "Event ID": "事件 ID",
  Yes: "是",
  No: "否",
  "Start maintenance": "开启维护",
  "End maintenance": "结束维护",
  "Resume writes?": "恢复写入？",
  "Pause writes before maintenance?": "维护前暂停写入？",
  "Writes resumed.": "已恢复写入。",
  "Maintenance started.": "已开启维护模式。",
  "Background budget": "后台 Token 预算",
  "Could not save settings.": "未能保存设置，请检查输入后重试。",
  "Eval policy": "事件评估策略",
  "Agent defaults": "Agent 默认设置",
  "Default permissions": "默认权限",
  Saved: "已保存",
  Save: "保存",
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
  "Comparison model (optional)": "对照模型（可选）",
  "Comparison mode": "对照模式",
  "Decision model": "原生决策模型",
  "Chat model": "通用对话模型",
  "provider/model": "服务商 ID/模型 ID",
  "Use a chat model for yes or no answers. Only decision models report probabilities.":
    "通用对话模型逐条判断是否匹配。只有原生决策模型会返回匹配概率。",
  "Compare recent decisions": "查看近期对照",
  "Latest 200 decisions": "最近 200 条决策",
  Compared: "已对照",
  "Mean latency": "平均耗时",
  "Rule differences are relative to the original assessment.":
    "以下统计以原评估器的判断为参照。",
  "Missed matches": "少匹配",
  "Extra matches": "多匹配",
  "Leave blank to disable. For comparison only, Core sends rules, event sources, types, times and container names to this provider. Calls use the background budget.":
    "留空可关闭。启用后，Core 会将规则、事件来源、类型、时间和容器名称发送给该服务商。结果仅供对照，调用计入后台预算。",
  "Enter a provider and model separated by a slash.":
    "请输入服务商 ID 和模型 ID，用斜杠分隔。",
  "Permission mode": "权限模式",
  "Plan only": "只读计划",
  "Manual (ask each time)": "Manual（每次询问）",
  "Auto (model decides)": "Auto（模型决策）",
  "Allow edits": "允许编辑",
  "Full Access": "Full Access（完全访问）",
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
  "Maintenance mode. Some writes are paused.":
    "维护中，部分写入已暂停，后台仍可能写入。",
  "Saved, but some data could not be refreshed.":
    "已保存，但部分数据未能刷新。",
  "HTTP sends your token without encryption. Use HTTPS on shared networks.":
    "HTTP 会明文传输令牌。在共享网络上请使用 HTTPS。",
  "Switch language": "切换语言",
  Overview: "运行概览",
  Resources: "资源管理",
  Files: "文件管理",
  Downloads: "下载中心",
  "Hosts & services": "主机与服务",
  "Media lookup": "媒体查询",
  Usage: "用量统计",
  "Date range": "统计周期",
  Today: "今天",
  "Last 7 days": "近 7 天",
  "Last 30 days": "近 30 天",
  "Total tokens": "Token 总量",
  "Metered runs": "计量次数",
  "Cache hit rate": "缓存命中率",
  "Estimated cost": "预估费用",
  "Price unknown": "价格未知",
  Partial: "部分计价",
  "Usage by provider": "服务商用量",
  "Previous period": "上一周期",
  "Runs without verified prices": "价格未确认的次数",
  "Runs using fallback prices": "按备用单价估算的次数",
  "Monthly model budget": "模型月度预算",
  "Alerts off": "提醒已关闭",
  "Warn at (%)": "预警比例 (%)",
  "Monthly warning threshold reached. Work continues.":
    "本月预估费用已达预警线，任务仍会继续运行。",
  "Monthly budget reached. Work continues.":
    "本月预估费用已达预算，任务仍会继续运行。",
  "Runs with unverified prices this month": "本月价格未确认的次数",
  "Budget and model prices": "预算与模型单价",
  "Alerts only. Leave the monthly budget empty to disable alerts.":
    "预算仅用于提醒。月度预算留空即可关闭提醒。",
  "Monthly budget (USD)": "月度预算（美元）",
  "Save budget": "保存预算",
  "Fallback USD per million tokens applies to future runs without a positive runtime estimate. Enter zero for free tokens.":
    "若运行时未上报正数费用，后续用量将按以下备用单价估算（美元 / 百万 Token）。免费项填 0。",
  "Enter provider and model": "手动填写服务商与模型",
  "Model ID": "模型 ID",
  "Save prices": "保存单价",
  "Remove prices": "移除单价",
  "Could not save cost settings. Check the values and try again.":
    "费用设置保存失败，请检查填写的值后重试。",
  "Daily usage": "每日用量",
  "Uncached input": "未缓存输入",
  Output: "输出",
  "Cache read": "缓存读取",
  "Cache write": "缓存写入",
  "Usage by model": "模型用量",
  Model: "模型",
  "No usage recorded in this period.": "此时段暂无用量记录。",
  "Only runs reporting tokens are counted. Estimates exclude unpriced usage and may differ from provider invoices.":
    "仅统计运行时上报的 Token。预估费用不含未计价用量，实际费用以服务商账单为准。",
  "Usage data is unavailable.": "无法获取用量数据。",
  Retry: "重试",
  "Events & rules": "事件与规则",
  Schedules: "定时任务",
  "Run once to verify this inspection before resuming.":
    "请先手动运行一次，复查巡检后再启用。",
  "Open in App": "在 App 中打开",
  Skills: "技能",
  "Pi plugins": "Pi 插件",
  "Pi is not active.": "当前未启用 Pi 运行时。",
  Installed: "已安装",
  Install: "安装",
  Search: "搜索",
  Manage: "管理",
  "No results": "没有匹配项",
  "Back to local list": "返回本地列表",
  "Install Pi plugin?": "安装 Pi 插件？",
  "Plugins run code on the Agent. Only install trusted packages.":
    "插件会在 Agent 上运行代码，请仅安装可信的软件包。",
  "Review third-party instructions before enabling.":
    "导入后默认停用，请检查技能内容后再启用。",
  "Import skill?": "导入技能？",
  "Imported. Review and enable it in Skills.":
    "已导入。请在技能管理中检查内容并启用。",
  "Plugin settings saved. Reopen the session to apply changes.":
    "插件配置已保存，部分改动需要重启 Agent 后生效。",
  "Search skills.sh": "在 skills.sh 搜索技能",
  "Search npm": "在 npm 搜索插件",
  MCP: "MCP 服务",
  "App push": "App 配对与推送",
  Notifications: "通知渠道",
  "Notification targets": "通知目标",
  "No notification targets yet.": "还没有通知目标。",
  "Add target": "添加目标",
  "Edit target": "编辑目标",
  Channel: "渠道",
  Loading: "加载中…",
  Pending: "待发送",
  Unknown: "结果未知",
  "Last accepted": "最近受理",
  "Send test": "发送测试消息",
  "Retry test": "重试测试",
  "Retry delivery": "重试投递",
  "Retry queued": "已安排重试",
  "This retry is no longer available. Check the latest status.":
    "该次重试已失效，请查看最新状态。",
  "Could not request a retry. Refresh and try again.":
    "无法安排重试，请刷新后再试。",
  "Test message": "测试消息",
  Notification: "业务通知",
  "Filter by target": "按目标筛选",
  "All targets": "全部目标",
  "Other target": "其他目标",
  "No retained deliveries.": "暂无留存的投递记录。",
  "The export covers all pages for this filter and omits identifiers and message content.":
    "导出当前筛选条件下的全部记录，省略标识符和消息正文。",
  "Core could not save this test. Check the destination before retrying.":
    "本次测试记录未能保存，请先核对收件情况再重试。",
  "Confirm receipt": "确认收件",
  "Track the next test": "跟踪下一次测试",
  "Shares this Core address with the recipient for a 15-minute test link. Automatic receipts require a connected receiver.":
    "收件人将看到当前 Core 地址，测试链接有效期为 15 分钟。自动回执需要接入收件程序。",
  "Tracking requires the admin page and Core on the same HTTPS or loopback origin.":
    "跟踪功能要求管理页面与 Core 同源，并使用 HTTPS 或本机回环地址。",
  "Tracking deadline": "跟踪截止",
  "Receiver reported delivery": "收件程序已回执",
  "Signed-in link open": "已登录访问链接",
  "Signing in will record this test link as opened.":
    "登录后将记录本次测试链接的访问。",
  "Test link opened. Manual receipt confirmation is separate.":
    "已记录测试链接访问。如需人工确认收件，请单独操作。",
  "Could not record the link open. The test may have expired.":
    "未能记录链接访问，测试可能已过期。",
  Confirm: "确认",
  "Receipt confirmed": "已人工确认收件",
  "Confirm only if the received message shows this reference.":
    "请核对已收到的测试消息，只有编号一致时才确认。",
  "The provider outcome is unknown.": "服务商受理结果未知。",
  "The test has expired or the target changed. Send a new test.":
    "测试记录已过期或目标已变更，请重新发送测试消息。",
  "Could not confirm receipt. Refresh and try again.":
    "无法确认收件，请刷新后重试。",
  Queued: "已排队",
  "Provider accepted": "服务商已受理",
  Skipped: "已跳过",
  "Core will retry automatically.": "Core 会自动重试。",
  "Check that the channel is configured.": "请检查渠道配置是否完整。",
  "Check the target settings and rate limits.":
    "请检查目标配置和发送频率限制。",
  "Could not load notification targets.": "无法加载通知目标。",
  "Settings changed. Review the current targets and try again.":
    "配置已有变动，请核对最新目标后重试。",
  "Re-enter or clear the masked credentials after changing the server URL.":
    "服务地址已变更。请重新输入或清空原有凭据。",
  "Tests send one message immediately, even when a target is disabled or quiet hours are active.":
    "测试会立即发送一条消息，即使目标已停用或当前处于免打扰时段。",
  "New targets start disabled. Send a test, then enable the target to receive all categories.":
    "新目标默认停用。请先发送测试消息，确认收件后再启用，默认接收所有类别的通知。",
  "Remove this notification target?": "确认移除此通知目标？",
  "Check the address and required fields.": "请检查目标地址和必填项。",
  "Provider accepted the test. Check the destination for receipt.":
    "服务商已受理测试消息，请在接收端确认收件。",
  "Result unknown. Check the destination before retrying.":
    "结果未知，请先核对收件情况再重试。",
  "Temporarily unavailable. Test again later.":
    "服务暂不可用，请稍后重新测试。",
  "Rejected. Check credentials and destination permissions.":
    "发送被拒绝，请检查凭据和目标权限。",
  "Server credentials": "服务端凭据",
  "These credentials apply to all targets on this channel. Saving replaces the current values.":
    "该渠道的所有目标共用这些凭据。保存会替换原有值。",
  "Credentials saved": "凭据已保存",
  "Save credentials": "保存凭据",
  "Bot token": "机器人令牌",
  "SMTP URL": "SMTP 地址",
  "From address": "发件地址",
  "Webhook URL": "Webhook 地址",
  "Robot webhook URL": "机器人 Webhook 地址",
  "Chat id or @username": "聊天 ID 或 @用户名",
  "Topic id": "话题 ID",
  "Server or topic URL": "服务器或主题地址",
  Topic: "主题",
  "Access token": "访问令牌",
  "Device key": "设备密钥",
  "Signing secret": "签名密钥",
  "Application recipient": "应用接收成员",
  Recipients: "收件人",
  Email: "电子邮件",
  WeCom: "企业微信",
  "WeChat ClawBot": "微信 ClawBot",
  "WeChat channel ID": "微信通道 ID",
  "Search channels": "搜索通知渠道",
  Details: "详情",
  "No GitHub source recorded.": "未记录 GitHub 来源。",
  "Could not load details.": "无法加载详情。",
  "Scan with WeChat": "微信扫码登录",
  "PIN shown in WeChat": "微信显示的验证码",
  Verify: "验证",
  "Could not connect to WeChat. Try again.": "微信连接失败，请重试。",
  "Send ClawBot a text in WeChat before testing. Only the account that scanned the code receives notifications.":
    "试发前，请先在微信里给 ClawBot 发一条文字消息。通知只发给扫码登录的微信账号。",
  "Feishu bot": "飞书机器人",
  DingTalk: "钉钉",
  "Unsaved push changes": "未保存的推送变更",
  "Unsaved notifications may be lost on restart. Check disk space and permissions. Core will retry.":
    "当前有未保存的通知，重启可能丢失。请检查磁盘容量和目录权限，Core 会自动重试。",
  "Core could not read the push queue. Preserve the data directory and check the last backup.":
    "推送队列读取失败。请保留数据目录，核对最近的备份。",
  "Push storage is disabled. Restarting clears the queue.":
    "推送持久化未启用，重启会清空队列。",
  "Core preserved a damaged queue separately. Check the backup before restoring.":
    "损坏的队列原件已单独保留。恢复前请核对备份。",
  "Queue saved": "队列已保存",
  "Daily limit resets": "每日配额重置时间",
  "Held during quiet hours": "免打扰暂存事件",
  Evicted: "超限移除",
  Release: "预计解除",
  "Expiring before release": "解除前将过期",
  "Pending quiet hours changes. Check disk space and permissions.":
    "免打扰队列尚未保存或转交，请检查磁盘空间和权限。",
  "Queued. Device receipt is unconfirmed.": "已排队，设备收件尚未确认。",
  "APNs accepted the notification. Device receipt is unconfirmed.":
    "APNs 已受理，设备收件尚未确认。",
  "Result unknown. Check the device before retrying.":
    "投递结果未知，重试前请核对手机收件情况。",
  "Temporary failure. Core will retry.": "暂时失败，Core 将重试。",
  "Delivery failed. Check the Relay configuration.":
    "投递失败，请检查 Relay 配置。",
  "Skipped. Check the subscription and approval status.":
    "已跳过，请检查订阅和审批状态。",
  "Relay maintenance. Core will retry automatically.":
    "Relay 维护中，Core 将自动重试。",
  "Relay offline. Check the connection.": "Relay 离线，请检查连接。",
  "Waiting for quiet hours to end.": "等待免打扰结束。",
  "This notification will expire during quiet hours.":
    "本条通知在免打扰结束前会过期。",
  "Removed because the quiet hours queue was full.":
    "免打扰暂存已满，本条通知已移除。",
  "Notification expired. Check the App for pending work.":
    "通知已过期，请在 App 中查看待处理事项。",
  "Daily limit reached. You can still handle approvals in the App.":
    "今日配额已用尽，仍可在 App 中处理审批。",
  "APNs temporarily refused delivery. Retries exhausted.":
    "APNs 暂时拒绝投递，已达到重试上限。",
  "Device token expired. Register again in the App.":
    "设备令牌已失效，请在 App 中重新登记。",
  "APNs rejected the request. Check the Relay configuration.":
    "APNs 已拒绝请求，请检查 Relay 配置。",
  "Delivery history": "投递历史",
  "Export JSON": "导出 JSON",
  "The export includes all retained deliveries for this device. It omits IDs, tokens and message content.":
    "导出该设备的全部留存记录，省略标识符、令牌和消息正文。",
  "Could not export delivery history. Try again.": "无法导出投递历史，请重试。",
  "Latest test": "最近测试",
  "Revocation pending": "撤销待同步",
  "Latest alert": "最近提醒",
  "Test rate limit reached": "触发测试推送频率限制",
  "Temporary failure": "暂时失败",
  "Relay maintenance": "Relay 维护中",
  "Relay offline": "Relay 离线",
  "Last failed delivery": "最近投递失败",
  "Last revocation check": "上次检查撤销同步",
  "Next check": "下次检查",
  "Attempts (latest 20)": "投递尝试（最近 20 次）",
  "No retained record": "可查范围内无记录",
  "Test rate limit reached. Core will retry automatically.":
    "测试推送过于频繁，Core 将自动重试。",
  "Check notification permissions, connectivity and receipt on the device.":
    "请核对设备通知权限、网络和实际收件情况。",
  "Could not load delivery history.": "无法加载投递历史。",
  "No retained records for this device.": "可查询范围内没有该设备的记录。",
  Alert: "实际提醒",
  "Next attempt": "下次尝试",
  "Run /notifications telegram in the TUI, or set THEBE_TELEGRAM_BOT_TOKEN.":
    "请先填写服务端凭据，或设置 THEBE_TELEGRAM_BOT_TOKEN。",
  "Run /notifications smtp in the TUI, or set THEBE_SMTP_URL and THEBE_SMTP_FROM.":
    "请先填写服务端凭据，或设置 THEBE_SMTP_URL 和 THEBE_SMTP_FROM。",
  Connectors: "外部连接器",
  Connected: "已连接",
  "Refresh data": "刷新数据",
  "Reload settings and discard unsaved edits?":
    "重新读取设置会丢失未保存的修改，继续吗？",
  "Model preview": "模型试聊",
  Chat: "聊天",
  "Main conversation": "主会话",
  "How can I help?": "今天想检查什么？",
  "Try a model": "想试试模型的哪项能力？",
  "System health": "系统健康巡检",
  "Pending tasks": "梳理待办",
  "Recent activity": "近期动态",
  "Check host resources, container health and recent errors.":
    "帮我检查主机资源占用、容器健康状态和最近的异常。",
  "Summarize pending approvals, active tickets and scheduled jobs.":
    "汇总待审批事项、进行中的工单和定时任务。",
  "Summarize recent changes and anything I should follow up on.":
    "帮我梳理最近的变化，标出需要我跟进的事项。",
  "Explain a command": "解释命令",
  "Compare options": "对比方案",
  "Explain what docker stats --no-stream shows.":
    "解释一下 docker stats --no-stream 会显示哪些信息。",
  "Compare a full backup and an incremental backup in a table.":
    "用表格对比全量备份和增量备份。",
  "Copy message": "复制消息",
  "Copy snippet": "复制代码",
  "Reuse message": "填入输入框",
  "Suggested replies": "建议回复",
  "Restore failed message": "找回发送失败的消息",
  "Generating…": "正在生成…",
  "Stopping…": "正在停止…",
  "Running tool": "正在调用",
  "Waiting for approval": "等待审批",
  "Stop generating": "停止生成",
  "Reply stopped": "已停止生成",
  "Jump to latest": "回到最新消息",
  Send: "发送",
  "Enter to send · Shift + Enter for a new line":
    "Enter 发送 · Shift + Enter 换行",
  "Chat history": "聊天记录",
  "Search messages": "搜索聊天记录",
  "Earlier messages": "加载更早的消息",
  "No messages found.": "暂无匹配的消息",
  "History changed. Refresh and try again.": "记录已更新，请刷新后再试。",
  "Tab storage is blocked. Refreshing will require signing in again.":
    "浏览器阻止了标签页存储，刷新后需重新登录。",
  "Main conversation shared with the App": "与 App 共享主会话",
  "Tests run independently, without tools or history.":
    "试聊相互独立，不调用工具，不写入主会话。",
  "Configure a provider to test a model.":
    "请先在「服务商与模型」中配置可用模型。",
  "Enter a test prompt": "输入问题，测试模型回复",
  "Attach log": "附加日志",
  "Choose a text log or configuration file up to 12 KB.":
    "请选择 12 KB 以内的文本日志或配置文件。",
  "Save text as UTF-8 before attaching it.": "请先将文件保存为 UTF-8 文本。",
  "Sending shares this file with the model provider. Remove secrets first.":
    "发送时会将文件内容交给模型服务商，请先移除密码、密钥等敏感信息。",
  "Preview is limited to 24 KB.": "试聊问题和附件合计不能超过 24 KB。",
  "Model unavailable": "模型不可用",
  "Providers & models": "服务商与模型",
  "Main session model": "主会话模型",
  "Current model": "当前模型",
  "Current model unavailable": "当前模型不可用",
  "Model test failed. Check the endpoint, API key and model ID.":
    "模型测试失败，请检查服务地址、API 密钥和模型 ID。",
  "Model replied.": "模型已响应",
  "Main session model saved.": "主会话模型已保存。",
  "Test model": "测试模型",
  "Search models by name or ID": "搜索模型名称或 ID",
  "Search providers by name or ID": "搜索服务商名称或 ID",
  "Custom provider": "自定义服务商",
  "Add custom provider": "添加自定义服务商",
  "Pi model catalog": "Pi 模型目录",
  "Select models": "选择要保存的模型",
  "Model IDs": "已选模型",
  "Model to test": "待测试模型",
  "Fetch models": "获取模型",
  "Could not fetch models.":
    "获取模型失败，请检查服务地址、密钥和模型列表接口。",
  "No models returned.": "服务商没有返回模型。",
  "Models found": "已获取模型",
  "Model already added.": "已添加这个模型 ID。",
  "Enter a model ID": "手动输入模型 ID",
  "Add model": "添加模型",
  "Save the API key before testing this provider.":
    "请先保存内置服务商的 API 密钥。",
  "Set prices": "配置单价",
  "Model prices": "模型单价",
  "Edit prices": "编辑单价",
  "Set as main model": "设为主会话模型",
  "Configure a provider below to make models available.":
    "暂无可用模型。请先在下方配置服务商。",
  Provider: "服务商",
  "Select provider": "选择服务商",
  "Not configured": "未配置",
  "Add provider": "添加服务商",
  "Sign in to this provider from the App.": "请在 App 中登录此服务商。",
  "Skill content exceeds 1 MiB.": "技能内容不能超过 1 MiB。",
  "Invalid MCP server name":
    "请用字母或数字开头，仅含字母、数字、下划线或短横线，最多 64 个字符。",
  "MCP URL must use HTTP or HTTPS without embedded credentials":
    "请输入不含账号密码的 HTTP 或 HTTPS 地址。",
  "Invalid time zone.": "请输入有效的时区，例如 Asia/Shanghai。",
  "Invalid cron expression.": "请输入有效的五段 Cron 表达式，例如 0 3 * * *。",
  "Required field": "此项必填",
  "Provider ID already exists.": "该服务商 ID 已存在，请从列表中选择。",
  "Switch the main model before removing it.":
    "请先切换主会话模型，再移除此模型。",
  "Provider saved.": "服务商已保存。",
  "Provider ID": "服务商 ID",
  "Invalid provider ID.":
    "请以字母或数字开头，仅使用字母、数字、点、下划线或短横线，最多 128 个字符。",
  "API format": "接口类型",
  "API key": "API 密钥",
  "Leave blank to keep the saved key": "留空保留原密钥",
  "Model IDs, one per line": "模型 ID，每行一个",
  "Save provider": "保存服务商",
  "Only enter keys over HTTP on a trusted network.":
    "当前使用 HTTP，请仅在可信网络中输入密钥。",
  "Enter 1–500 unique model IDs.": "请输入 1 至 500 个不重复的模型 ID。",
  "Enter an HTTP or HTTPS base URL without credentials or query parameters.":
    "请填写 HTTP 或 HTTPS 服务地址，勿包含凭据、查询参数或锚点。",
  "Enter a new API key when changing hosts.":
    "更换服务主机、端口或协议时，请重新填写 API 密钥。",
  ACP: "ACP 接入",
  You: "我",
  "Message Thebe Agent": "给 Thebe Agent 发消息",
  "No reply received.": "未收到回复。",
  "Client configuration": "客户端配置",
  "Copy configuration": "复制配置",
  "No ACP sessions yet.": "还没有 ACP 会话。",
  "Workspace path": "工作区绝对路径",
  "ACP sessions": "ACP 会话",
  "Last active": "最近活动",
  "Run thebe-acp through a local stdio client. The workspace must match the Agent configuration.":
    "用本地客户端通过 stdio 启动 thebe-acp。工作区路径须与 Agent 配置一致。",
  "Loading…": "加载中…",
  "Some data could not be loaded": "部分数据加载失败",
  "Sign out": "退出登录",
  "Sign in": "登录",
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
  "Enabled schedules": "已启用定时任务",
  "Enabled skills": "已启用技能",
  "Enabled MCP servers": "已启用 MCP 服务",
  "Paired push devices": "已配对推送设备",
  "Quick actions": "快捷入口",
  "View schedules": "查看定时任务",
  "Manage skills": "管理技能",
  "Check MCP services": "检查 MCP 服务",
  "Pair an App device": "配对 App 设备",
  "Deployment diagnostics": "部署诊断",
  "Restart Thebe": "重启 Thebe",
  "Restart Thebe now? Active requests will drain first.":
    "现在重启 Thebe？系统会先处理完正在执行的请求。",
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
  "Thebe skill templates": "Thebe 技能模板",
  "Review and save a template, then enable the skill. Services and permissions are configured separately.":
    "检查模板内容，保存后再启用技能。关联服务和权限需单独配置。",
  "Check a media library": "查找影视",
  "Find and organize episodes": "补集与整理",
  "Recommend music": "音乐推荐",
  "Find photos": "查找照片",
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
  "Connect this MCP service?": "接入这个 MCP 服务？",
  "Approve connection": "批准接入",
  "Allow this action once?": "允许执行这次操作吗？",
  "Allow once": "仅允许这一次",
  "subtitle cues": "条字幕",
  "Acquire this movie": "获取这部电影",
  "Acquire the entire season": "获取整季",
  "Mediary chooses the release. Destination drive":
    "巡影会自行选择版本。目标网盘",
  "Original drive": "原网盘",
  "Resume from the saved order without transferring again":
    "从原订单继续入库，不会再次转存",
  "Transfer this movie": "转存这部电影",
  "Add STRM and NFO files and refresh the configured Emby folder only":
    "新增 STRM 播放入口和 NFO 元数据，只刷新已配置的 Emby 目录",
  "Add one Chinese-labelled SRT from another version of this episode and refresh this Emby entry. Keep all originals. Timing may differ.":
    "从同一集的其他版本新增一份标为中文的 SRT 字幕，仅刷新此 Emby 条目。保留所有原件，字幕可能与对白不同步。",
  "Cannot verify pending approvals. Reconnecting…":
    "暂时无法核对待审批操作，正在重新连接…",
  "Decision unconfirmed. Check the request before retrying.":
    "尚未确认审批结果，请核对当前请求后再试。",
  "Add one alternate video and a new playback entry. Keep existing versions and subtitles.":
    "新增这一集的一个版本和独立播放入口，保留现有版本和字幕。",
  "Check the preview in chat. This may save the video and subtitles, create a playback entry and notify Emby.":
    "请核对对话中的补集预览。执行后可能会保存视频和字幕、创建播放入口并通知 Emby。",
  "No argument summary available.": "未提供参数摘要。",
  "Only this request will be allowed. Decline if the details are incomplete or unexpected.":
    "批准仅对本次请求生效。若信息不全或与预期不符，请拒绝。",
  "Review request": "查看请求",
  "Review later": "稍后处理",
  "Open this conversation in Thebe to play.":
    "在 Thebe App 打开这条对话，点按卡片播放。",
  Decline: "拒绝",
  "Core will save this server and check its tools. New Code Mode sessions can use it. This approval does not grant automatic access to its tools.":
    "Core 将保存服务并检查工具清单，新建的 Code Mode 会话可以使用它。本次只批准接入，调用工具仍按权限设置执行。",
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
  "Pair for push notifications": "通知配对",
  "No devices paired for push notifications.": "暂无接收推送通知的设备。",
  "Could not load push devices.": "无法读取推送设备，请刷新重试。",
  "Sign in to Thebe in the App, then scan the code to verify the server fingerprint.":
    "在 App 内登录 Thebe 后扫码，App 会校验服务器指纹。",
  "Create five minute pairing QR": "生成推送二维码（5 分钟有效）",
  "Push pairing requires a configured HTTPS relay on the server.":
    "推送配对暂不可用。请检查服务器的 HTTPS 推送中继配置。手机仍可单独连接 Thebe Agent。",
  "Open this page over HTTPS to create a push QR, or register in the App under Settings → Notifications.":
    "请通过 HTTPS 打开此页面生成推送二维码，也可以在 App 的「设置 → 通知」中直接登记。",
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
  "Stop push notifications for this device?": "确认停止向此设备推送？",
  "App access is managed separately.": "App 访问权限需单独管理。",
  "Push stopped locally. Waiting for Relay confirmation.":
    "本地已停发，等待中继确认。",
  "Only approval alerts are available. Upgrade the Relay to enable more options.":
    "当前仅支持审批提醒，升级推送中继可开启更多功能。",
  "Relay capabilities could not be verified. Core will still attempt approval alerts.":
    "无法确认推送中继的能力，Core 仍会尝试发送审批提醒。",
  "Enable Ticket alerts": "开启工单提醒",
  "Disable Ticket alerts": "关闭工单提醒",
  "Ticket alerts enabled": "已开启工单提醒",
  "Ticket alerts disabled": "已关闭工单提醒",
  "APNs accepted the test. Device receipt is unconfirmed.":
    "APNs 已受理测试推送，尚未确认设备是否收到。",
  "Test push result unknown. Check the device.":
    "测试推送结果未知，请在设备上核对。",
  "Test push waiting for retry.": "测试推送等待重试。",
  "Test push failed.": "测试推送失败。",
  "Test push skipped.": "已跳过测试推送。",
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
  "Enter a server name.": "请输入服务名称。",
  "Enter a server URL.": "请输入服务地址。",
  Description: "描述",
  "Tools confirmed read only, one per line": "确认只读的工具名称（每行一项）",
  "Add server": "添加服务",
  servers: "个服务",
  tools: "个工具",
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
  Checked: "检查时间",
  "capabilities discovered": "项能力已发现",
  "Discover services": "发现服务",
  "Discover tools on enabled servers without calling them.":
    "刷新已配置的服务，只列出已启用服务的工具，不调用工具。",
  "Configuration file": "配置文件",
  Environment: "环境变量",
  Recheck: "重新检查",
  "Check the credentials and server access permissions.":
    "请检查凭据和服务访问权限。",
  "Check the address or process, then retry.":
    "请检查服务地址或进程，然后重试。",
  "Verify that this endpoint supports MCP and tool discovery.":
    "请确认服务端支持 MCP 和工具发现。",
  "Disabled tools": "已停用工具",
  "Disable tool": "停用工具",
  "Enable tool": "启用工具",
  "MCP tool enabled": "已启用 MCP 工具",
  "MCP tool disabled": "已停用 MCP 工具",
  "Restoring a tool keeps its approval requirements.":
    "重新启用后，工具仍遵循原有审批规则。",
  "No MCP servers configured.": "尚未配置 MCP 服务。",
  "Add an MCP server to run a connection check.":
    "添加 MCP 服务后即可执行连接检查。",
  "No tools discovered yet.": "尚未发现工具。",
  "Review paired devices and test push delivery.": "查看已配对设备并测试推送。",
  active: "台有效设备",
  Revocation: "撤销状态",
  "The server did not return a pairing invitation": "服务器未返回配对邀请",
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
