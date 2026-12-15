# 2026-12-15 `thebe-agent` 与 Lite Admin 审计基线及收敛范围

本目录保存 2026-12-15 对 `thebe-agent`（Agent 核心、运行时、交付层）与内置 Lite Admin（`web/`）的完整只读代码审计文档及 TDD 前的任务切分规范，明确区分已落地项、非 DSH 待修项、Lite Admin 待修项与独立隔离的 DSH 待修项。`thebe-web-next` 与 `ui/` 不在本次范围。

## 基线与已交付提交

最初只读审计采集于 2026-12-15 `thebe-agent` `dev` 分支（`6ff6e65`）。截至当前 Spec 基线 **`e473352`**（2026-12-15 `dev`），以下两组修复已经落地并通过验证：

### A. 本轮已完成的 Pi、通用安全、HTTP 与 CLI/TUI 修复（14 笔提交）

| 批次    | 提交      | 解决的问题                                                                                                                       | 主要文件                                                                                                 |
| ------- | --------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Pi-1    | `ffebee3` | 修复活 Pi 会话 `resumeSession` 与 `branch_in_place` 回退裸 local bash 绕过 OS 沙盒与环境变量清洗                                 | `src/adapters/pi/session/open-session.ts`, `src/adapters/pi/runtime.ts`                                  |
| Pi-2    | `f00f438` | `live` 缓存引用计数、幂等 `dispose()` 与退订 `session.subscribe`                                                                 | `src/adapters/pi/runtime.ts`, `src/adapters/pi/session/wrap-session.ts`                                  |
| Pi-3    | `bf06328` | 贯通 `AbortSignal` 至 `RuntimeSession.executeBash` 与 TUI `!command`                                                             | `src/agent/runtime/interface.ts`, `src/delivery/tui/chat/bash.ts`, `wrap-session.ts`                     |
| 安全-4  | `c1ca5f0` | 移除 `plan` 模式 `request()` 读工具自动放行，要求预检带参数与读取路径                                                            | `src/agent/internal/permission-control.ts`, `src/agent/security/permissions.ts`                          |
| 安全-5  | `7c33211` | `PATCH /v1/session/{id}` 严格校验、`Mandate` 检查、隔离 subagent 继承、`lookupRemembered` 去回退                                 | `src/delivery/http/routes/session-commands.ts`, `src/agent/internal/context.ts`, `permission-control.ts` |
| HTTP-6  | `ef384a6` | 使用 `node:net` `isIP` 约束私网地址检查，拦截伪造 `fc-`/`fd-`/`fe8-` 域名                                                        | `src/delivery/http/security.ts`                                                                          |
| 安全-7  | `878f1f3` | Docker CLI/API 守卫补 `--mount`/`-v=`/`--volumes`/`HostConfig.Mounts` 及写入/编辑路径符号链接解析                                | `docker-command-guard.ts`, `docker-api-guard.ts`, `command-risk.ts`                                      |
| CLI-8a  | `a40b193` | `thebe doctor` 传入 `config.runtime`，避免未设 `THEBE_RUNTIME` 时误跳过 Pi OS 沙盒检查                                           | `src/delivery/cli/commands/doctor.ts`, `src/delivery/tui/settings/config.ts`                             |
| CLI-8b  | `1709779` | 主 CLI 接线 `thebe token ...` 并强制 `token show` 检查终端 TTY                                                                   | `src/delivery/cli/args/parser.ts`, `cli/main.ts`, `cli/token.ts`                                         |
| TUI-8c  | `b0b31b9` | 共用 `launchThebeTuiSession` 与 `shutdownThebeTui`，补齐启动参数及 `/quit` 沙盒清理                                              | `src/delivery/tui/launch.ts`, `chat/shutdown.ts`, `cli/main.ts`, `tui/main.ts`, `help.ts`                |
| 配置-8d | `93a3a34` | TUI 与 Pi 同步写入 `models.json` 强制 `0o600`，Google `?key=` URL 编码                                                           | `src/delivery/tui/settings/provider-config.ts`, `src/adapters/pi/config/provider-config.ts`              |
| 复查-9  | `8d784d4` | 解析 IPv6 首组 16 进制值，拦截 `[fc::1]`/`[fd::1]`/`[fe8::1]` 零压缩绕过                                                         | `src/delivery/http/security.ts`                                                                          |
| 复查-10 | `d617004` | `posix.normalize` 处理 `//`/`/.`/`/etc/..`，拦非特权 `/root` 与 `/etc`、全局 prune 标志、`curl -XPOST/-d/--json` 与 cwd 相对软链 | `docker-command-guard.ts`, `docker-api-guard.ts`, `command-risk.ts`                                      |
| 复查-11 | `e473352` | 动态切换共享 `PiSession` 宿主上下文、`livenessRegistry` 改回调集合与清理全部兄弟包装器、修复冷态 `branch_in_place` `atEntryId`   | `open-session.ts`, `wrap-session.ts`, `src/adapters/pi/runtime.ts`                                       |

### B. 上游并行提交（`e473352` 基线中已包含）

| 提交      | 说明                                                              | 对原审计项的影响                                                                                                                         |
| --------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `f2ebfd2` | 修复 DSH 使用 `tar` 8 解压上游技能归档                            | 解决 DSH tarball 兼容，不影响其它 DSH 待修项                                                                                             |
| `91c8926` | 文档补充从本地构建启动 stdio MCP 服务                             | `W01`/`C15` 仍需补 `package.json` 的 `token`/`mcp` 行为对齐                                                                              |
| `ce0d4de` | 修复 `scripts/check-release.sh` 在 `smoke` 前运行 `npm run build` | Lite Admin P0 发布冒烟失效已**部分修复**；`oxfmt --check`、`$bin/vite` 校验、`web/` typecheck 与 `docs/DEPLOYMENT.md` 文案滞后留给 `W01` |
| `e75ef43` | 独立打包脚本保留锁定依赖与 `tar` 8 (`pack:core` / `check:pack`)   | 独立包安装链路已固化，相关文档同步纳入 `W01`                                                                                             |

完整逐项来源与技术细节均保留在 [ANALYSIS.md](ANALYSIS.md)（原文完整归档）。

---

## 领域范围与决策边界

### 1. Core / Delivery 与 Pi / DSH 边界

- Core 对话与后台生命周期的语义（`PermissionMode`、Ticket/Mandate、Goal、Schedule、Audit、Artifact、Gateway）由 `src/agent/` 与 `src/app/` 拥有；Pi 与 DSH 仅作为 `AgentRuntime` 适配实现。
- Pi 相关问题已于 `e473352` 全部收口。
- **DSH（`src/adapters/dsh/`）隔离政策：** 用户明确指示 DSH 将在后续独立评估去留（继续补齐或整体裁撤）。因此 **所有 DSH 专属修复全部收敛在 Track D（`D01`–`D06`）中完整记录并切分好了可执行卡片，但默认不随 Track C/W 自动执行**，等待用户显式指示保留后才启动。唯一共享文件 `src/agent/security/permissions.ts` 已在 `c1ca5f0` 为 `args === undefined` 补齐防自动放行基础，`D03` 记录剩余针对 DSH 无参路径与沙盒边界的端到端收尾。

### 2. Lite Admin (`thebe-agent/web/`) 产品边界取舍

按 [AGENTS.md](../../../AGENTS.md)、[ROADMAP.md](../../../ROADMAP.md) 与 [CORE-WEB-TUI.md](../../CORE-WEB-TUI.md)，Lite Admin 只作为面向运维者的表单式管理台，**禁止**演变为完整聊天、媒体或交互审批客户端。

| 候选方向                                                                                                                                   | 边界裁决                                              | 对应卡片         |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ---------------- |
| 已有页面的契约错位、401 登出、MCP 阻断、弹窗失误、响应式样式、中文枚举与类型门禁                                                           | **必须修复**                                          | `W01`–`W08`      |
| 维护模式切换（`quiesce`/`unquiesce`）、后台 Token 预算与 Eval Policy、Core 默认 Agent/权限/运行时设置、只读部署健康告警与 `/v1/audit` 查询 | **纳入范围（纯运维配置与只读诊断）**                  | `W09`            |
| Provider 密钥与通知渠道表单                                                                                                                | 可选后置（涉浏览器提交密钥，需 HTTPS 提示与严格校验） | 留作后续独立评估 |
| 会话聊天、历史、媒体、下载、文件浏览、容器重启、Tickets、实时审批队列、17 项厂商配置大盘                                                   | **明确不做**（交由独立 App / TUI 承载）               | 不生成卡片       |

## 基线实测记录（`e473352`）

- `npm test`：272 个测试文件共 2087 条通过，跳过 2 个外部实时联调文件共 5 条（`src/adapters/service-api/live.test.ts`、`src/adapters/mcp/live.test.ts`）。
- `npm run typecheck`：`tsc --noEmit` 0 错误（注：`tsconfig.json` 仍未纳入 `web/`，由 `W01` 解决）。
- `npm run lint`：`oxlint` 在 717 个文件上 0 警告、0 错误。
- `npm run build`：`tsdown && vite build web` 成功。
- `npm run format:check`：此前实测在 `docs/SANDBOX.md`、`vitest.config.ts`、`web/admin/shared/status.ts` 上存在格式/行宽漂移，已纳入 `W01` 统一收口。
