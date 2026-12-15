# 2026-12-15 `thebe-agent` 与 Lite Admin 深度分析全量归档

> 本文档完整保留 2026-12-15 对 `thebe-agent` 核心、运行时（Pi / DSH）、交付层（HTTP / SSE / `/mcp` / OpenAPI / CLI / TUI）以及内置 Lite Admin（`web/`）的只读审计分析正文与源码线索，并标注截至基线 **`e473352`** 的处理状态。所有未完成项均已拆分为可独立 TDD 落地的任务卡片，详见 [README.md](README.md)。

状态图例：

- `[已完成 <sha>]`：已在当前 `dev`（`e473352`）落地并通过验证。
- `[部分修复 <sha> → <Card>]`：关键主链路已修或外部提交覆盖部分路径，剩余部分见对应任务卡。
- `[待修 → <Card>]`：尚未修复，已拆分为前置无耦合或明确依赖的任务卡。
- `[DSH 待决策 → <Card>]`：DSH 适配器问题，已完整整理为独立卡片，待决定去留后执行。

---

## 一、基线测量与总体结论

1. 初始只读基线为 `6ff6e65`：`npm run typecheck` 0 错误，但 `tsconfig.json:14-17` 仅包含 `src`、`tsdown.config.ts`、`vitest.config.ts`，将 `web/` 排除在外；用 `tsc --ignoreConfig --noEmit --strict` 直接扫描 `web/admin` 与 `web/tests` 时除 2 条 `.css` 模块声明外无类型错误，且 `web/vendor/qrcode-generator/qrcode.d.mts` 已存在。
2. 初始 `npm run lint`（710 文件）0 警告 0 错误；`npm run format:check` 在 `docs/SANDBOX.md`、`vitest.config.ts`、`web/admin/shared/status.ts` 上报格式漂移。
3. 至当前基线 `e473352`：全量 `npm test` 通过 272 个测试文件共 2087 条（跳过 2 个外部实时测试共 5 条）；`npm run typecheck` 0 错误；`oxlint` 717 个文件 0 警告 0 错误；`npm run build`（`tsdown && vite build web`）通过。

---

## 二、Agent 核心与运行时问题（含 Pi 与 DSH）

### 1. P0 必现崩溃、权限越界与安全边界问题

1. **Host 白名单校验可被公网域名或零压缩 IPv6 绕过 `[已完成 ef384a6, 8d784d4]`**
   - 原问题：`src/delivery/http/security.ts:109-124` 的 `isPrivateAddress` 用 `/^f[cd]/i` 与 `/^fe[89ab]/i` 匹配私网前缀但未先检验 `isIP(host) === 6`，导致 `fc-evil.com` 等公网域名放行；后续复查又发现 `[fc::1]`、`[fd::1]`、`[fe8::1]` 经 IPv6 省略前导零后也会被前缀正则放行。
   - 处置：`ef384a6` 引入 `node:net` `isIP` 分族约束；`8d784d4` 解析首组 16 进制 hextet 整数严格限定 `0xfc00..0xfdff` 与 `0xfe80..0xfebf`。

2. **`pipelineBook` 在引导启动路径下必现 `TypeError` 崩溃 `[待修 → C01]`**
   - 源码位置：`src/app/bootstrap.ts:614-634`、`src/agent/internal/context.ts:415-432, 938`、`src/agent/tools/pipeline-tools.ts:68-113, 265`、`src/agent/pipeline/job-runner.ts:95-103, 365-417`
   - 机制：`bootstrap.ts` 向 `pipeline` 传了 `storage`（`StorageRegistry`），未传 `files`。`canRunPipelineJobs` 读取 `storage.snapshot().defaultProvider` 返回 `true`；随后 `context.ts:421` 用 `files: pipelineProviders.files!` 构建 `pipelineBook`，实传 `undefined`。任何下载/转存任务推进到文件放置阶段就会抛出 `TypeError: Cannot read properties of undefined`。
   - 调整：通过 `StorageRegistry` 动态解析当前默认 `FilesProvider`（保证重启与热切存储后均有效）。

3. **Pi 恢复活会话与 `branch_in_place` 分叉绕过 OS 沙箱、env 清洗及宿主监听隔离 `[已完成 ffebee3, f00f438, e473352]`**
   - 处置：`ffebee3` 在 `resumeSession` 与 `branch_in_place` 复用受限 bash 封装；`f00f438` 建立 `live` 缓存引用计数和幂等释放；`e473352` 进一步构建动态 `sessionHosts` 绑定栈切换活跃 `permissionHandler`、事件监听与工作区，完善 `livenessRegistry` 回调集合和冷态 `atEntryId` 跳转。

4. **`plan` 模式允许越界读取宿主机任意文件 `[已完成 c1ca5f0]`**
   - 处置：`src/agent/internal/permission-control.ts` 移除 `request()` 中对 `plan` 模式读工具的盲目 `"allow"`；`permissions.ts` 预检要求 `args` 存在且 `read` 必须提供路径，越界读取交由人工审批或无人时拒绝。

5. **DSH 无参数审批被工作区读预检放行及死哈希键问题 `[部分修复 c1ca5f0 / DSH 待决策 → D03]`**
   - 原问题：DSH SDK 的 `approval/request` 不带工具参数（`request.args === undefined`，`src/adapters/dsh/runtime.ts:527-535`）。`c1ca5f0` 已修补 `createWorkspaceAccessPolicy.preflight` 在缺失 `args` 或 `read` 路径时返回 `"ask"`。
   - 剩余待梳理项（如保留 DSH）：`rememberedPermissionKey` (`src/agent/security/permissions.ts:110-112`) 仍会对 `args ?? {}` 计算死哈希，`rememberedDecision` 会跳过高危无参工具的单次请求拒绝而退回工具/会话通配放行；且 DSH 原生工具仍缺与 Pi 对齐的命令参数与宿主机网络白名单约束。

6. **`PATCH /v1/session/{id}` 可注入 `rememberedPermissions` 绕过 Mandate 与子代理隔离 `[已完成 7c33211]`**
   - 处置：`routes/session-commands.ts` 严格校验键值类型；`permission-control.ts` 先行检查 `bypassLeavesTheMandate`，阻断子代理（`scopeId !== thebeSessionId`）继承父会话记忆放行，并移除 `lookupRemembered` 的活动会话回退。

7. **驻留主会话自主轮次未标记 `nonInteractive: true`，且后台禁写只写在提示词中 `[待修 → C02]`**
   - 源码位置：`src/agent/main-session/service.ts:138, 174-336, 468-509`、`src/agent/main-session/resident.ts:355`、`CONTEXT.md:93, 149`
   - 机制：`askResidentMainSession` 调用 `runMainSession(input, {}, true)` 未传 `nonInteractive: true`。当用户曾给主会话设置 `bypassPermissions` 时，外部 Source 事件驱动的后台自主轮次也会继承 `bypassPermissions` 并自动放行 `ticket_delegate`、`decision_accept` 等动作；在 `manual` 下则会挂起等待 10 分钟人工审批。`CONTEXT.md:149` 要求的后台禁止接受/驳回推断事项目前仅写在 Prompt 文本中，无代码层硬拒绝。
   - 调整：在自主轮次入口强制 `nonInteractive: true`，并在工具处理器中按活跃后台轮次硬拒绝禁止写的工具。

8. **DSH 原生工具结果与原始参数未脱敏即输出并写入转录 `[DSH 待决策 → D02]`**
   - 源码位置：`src/adapters/dsh/events.ts:92-138`、`src/adapters/dsh/runtime.ts:385-395, 448, 479, 685`
   - 机制：`mapDshSessionEvent` 只脱敏 `tool/call` 参数，对 `tool/result` 原样透传 `content.text`；`dsh/runtime.ts` `#persist` / `#consume` 直接把原始未脱敏 `DshSessionEventLike`（含原始工具参数和结果）写入 `thebe-transcript.jsonl` 并通过 `exportSession` 导出，违反 `AGENTS.md:75`。

9. **DSH bundle 安装器执行任意 npm 生命周期脚本 `[DSH 待决策 → D01]`**
   - 源码位置：`src/adapters/dsh/bundles.ts:40-56, 289-312`、`src/app/plugins-service.ts:388-401`
   - 机制：`validateDshBundleSpec` 允许任意包名，`installDshBundle` 调用 `npm install --prefix <prefix> --no-audit --no-fund <spec>` 未传 `--ignore-scripts`。

10. **Docker 与命令风险边界加强 `[已完成 878f1f3, d617004]`**
    - 已补齐 `--mount`、`-v=`、`system prune --volumes`、全局标志、`HostConfig.Mounts`、`curl -XPOST/-d/--json`/query 路径及写入/编辑符号链接解析（含 macOS `/private/etc` 与工作目录无 `workspacePath` 相对软链）。

---

### 2. P1 并发竞态、重启恢复、泄漏与业务适配器缺陷

11. **`runPrompt` 锁释放、`requestStop` 与 `pausedForPerson` 并发竞态 `[待修 → C03]`**
    - 源码位置：`src/agent/internal/context.ts:1145-1256`、`src/agent/internal/session-registry.ts:30, 59, 83, 93`、`src/agent/create.ts:674`、`src/agent/main-session/resident.ts:88, 295-307`
    - 机制：
      - `runPrompt` 在 409 冲突或 `queueOnly` 早退后会落入外层 `finally`，无条件删除 `state.promptLocks` 与 `permissions.nonInteractiveRuns` 中正在运行轮次的锁和标记；空闲时 `steer`/`followUp` 未持有 `promptLocks`。
      - `registry.requestStop` 是跨会话覆盖的全局回调，`residentMainSession` `abort()` 调用 `ctx.requestStop()` 会在别的会话运行后误中断错误会话。
      - `pausedForPerson` 为布尔值而非引用计数，并发人机询问会提前清空暂停标记唤醒驻留循环。

12. **会话单飞、DSH `readMessages` 副作用、`reapIdleSessions` 漏锁与元数据写竞态 `[待修 → C04]`**
    - 源码位置：`src/agent/internal/session-registry.ts:51-165`、`src/agent/internal/session-state.ts:43-59`、`src/agent/store.ts:137-195`、`src/app/foreign-sessions.ts:26-80`
    - 机制：`openSession` 无按会话单飞合并；`readMessages`（含 DSH 与跨运行时读）会触发 `resumeSession` + `dispose()` 干扰并行活跃会话；`reapIdleSessions` 忽略 `promptLocks`；`session-state.ts` 先写内存再落盘，且 Goals/Subagents/Sessions/Context 四方各自读改写同一 `sessions/<id>.json` 缺乏按会话串行化。

13. **重启恢复与队列防丢（Goals / TicketRecovery / Advancer / Devices）`[部分修复 → C05]`**
    - Goals：`src/agent/goals/service.ts:385-394` 已处理 `cancelled`，但 `420-443` 仍用裸 `if (interrupted)` 将用户取消的 Goal 覆盖为 `paused` 错误并重置 `finishedAt`。
    - 启动时序：`src/agent/create.ts:564-590, 620-627, 694-713` 中 `recoverSourceTriggers()` 与 `sourceRunner.start()` 未 `await ticketRecovery` 即判断 `isTicketLive`。
    - 推进器：`src/agent/pipeline/advancer.ts:66-70` 与 `context.ts:433-439` 未传 `onError`，任何单次异常会永久删除任务追踪。
    - 设备表：`src/delivery/http/devices.ts:91-112` 在解析前就设 `loaded = true`，首次 JSON 解析报错后第二次注册会用空数组覆盖全部设备。

14. **`TicketStore.prune()`、`schedules` 记账及 `tickets/control.ts` 读时写 `[待修 → C06]`**
    - 源码位置：`src/agent/tickets/store.ts:250-259, 451-734`、`src/agent/sources/store.ts:116-143`、`src/agent/schedules/service.ts:140-156`、`src/agent/tickets/control.ts:255-374, 565-666`
    - 机制：`prune()` 超 500 条时直接删最旧条目，未排除未终态 Ticket；多处先改内存再落盘；定时触发的 Goal 未在 `dispatch` 记入 Ticket，导致重启前 `/v1/tickets` 不可见；`ticketControl.get()`/`list()` 在读路径中副作用修改并落盘 Assignments 并全量扫描会话。

15. **Eval 超时会话泄漏、`ctx.active` 劫持、`testModel` 落盘与 `/mcp` 审计/策略隔离 `[待修 → C07]`**
    - 源码位置：`src/agent/create.ts:432-473`、`src/agent/sessions/service.ts:81, 203-229`、`src/agent/control/service.ts:252, 801-844`、`src/agent/security/audit/audit-log.ts:85, 106-143`
    - 机制：`evalService.assess` 超时未先 `interrupt` 会话，导致 `deleteSession` 返回 409 并被吞错；内部建会话无条件覆盖全局 `ctx.active`；`testModel` 未传 `inMemory: true`；`runBaseTool` 共用空键 `policy.beginRun()` 缺少 `endRun()`；`audit.jsonl` 未强制 `0o600` 与体积轮转。

16. **`bootstrap` 静态快照与 `quiesce`/热切换定时器、`FSWatcher` 及 Notifier 泄漏 `[待修 → C08]`**
    - 源码位置：`src/app/bootstrap.ts:692-763`、`src/app/create.ts:290-299, 584-591, 634-646`、`src/agent/internal/session-registry.ts:167-173`
    - 机制：缺少统一 `dispose` 清理 `reapIdleSessions` 定时器、`notificationConfig` 文件监视与旧 `notifier` 计时器；`bootstrapThebe` 返回值中的 `runtime`/`agent`/`model` 为启动时静态引用而非动态 getter，运行中切换运行时后调用方仍握住旧实例。

17. **IM 网关流式 `followUp` 错回旧回复与 QQ/WeChat/Telegram/Feishu 适配器缺陷 `[部分修复 → C09]`**
    - 源码位置：`src/agent/im/gateway.ts:547-607`、`src/adapters/sources/feishu.ts:261, 358-360`、`src/adapters/im/qq.ts:220, 589-641, 774`、`src/adapters/im/wechat/adapter.ts:130-182`、`src/adapters/im/telegram.ts:304-325, 571-580`
    - 机制：`gateway.ts:547` 已拦截忙时附件，但纯文本流式 `followUp` 仍走 `queueOnly` 立即把上一轮 `lastAssistantText()` 当本轮答复发回用户；Feishu 群聊无 @ 默认误判 `direct` 且幂等键直接截断前 50 字符；QQ `msg_seq` 按 1 递增碰撞分片与未带 `force=true` 刷 401；WeChat 退避忽略中断信号、`start()` 无防重且先推游标后投递；Telegram 429 死循环与三端循环退出未清 `loop`。

18. **子代理只读专家仍带 `bash` 且全员无法挂载外部 MCP `[待修 → C10]`**
    - 源码位置：`src/agent/subagents/profiles.ts:44-83`、`src/agent/subagents/api.ts:15, 80-115`、`src/agent/internal/context.ts:1037`
    - 机制：`diagnostics`、`log-analyzer`、`network-prober` 标为 `readOnly: true` 却列有 `"bash"`；同时 `context.ts:1037` 仅在 `sessionCallerId === callerId` 时装配 `runtimeMcp`，使所有子代理无法访问 `.thebe/mcp.json`。

19. **DSH 会话生命周期：`#resumePending`、`abort()` 并发 `#active` 竞态与 `loadTranscript` 失忆 `[DSH 待决策 → D04]`**
    - 源码位置：`src/adapters/dsh/runtime.ts:397-438, 608-610, 650-738, 817-838`
    - 机制：空会话调用 `setModel`/`setThinkingLevel`/`abort`/`suspend`/`credentialsChanged` 会误标 `#resumePending = true`；`abort()` 先同步清 `#active = false` 产生新一轮并发清理竞态；`loadTranscript()` 不恢复 `#seenEvents` 与 token 计数。

20. **DSH 外部 MCP 单点故障与子进程泄漏 `[DSH 待决策 → D05]`**
    - 源码位置：`src/adapters/dsh/external-mcp.ts:161-171, 304-307`、`src/adapters/dsh/runtime.ts:502-514, 817-838, 1044-1174`
    - 机制：`createExternalMcpSession` 串行连接未做单台隔离，任意服务器离线导致全部 DSH 会话创建失败；`createHarness` 抛错、`suspend()` 与 `credentialsChanged()` 未释放已起的外部 MCP 子进程。

21. **DSH MCP 60s 超时冲突、中止未撤权限、`cost: 0` 与 Provider/密钥双轨错配 `[DSH 待决策 → D06]`**
    - 源码位置：`src/adapters/dsh/runtime.ts:777, 1069, 1207-1372`、`src/app/bootstrap.ts:304`、`src/app/internal-mcp.ts:210-266`、`src/adapters/dsh/external-mcp.ts:210-256`、`src/agent/internal/permission-control.ts:18`
    - 机制：60s `toolCallTimeoutMs` 与 10 分钟审批 TTL / 90s 专家超时冲突，且 MCP 中止未撤销 Core `pendingPermissions`；`getContextUsage()` 硬编码 `cost: 0` 令成本预算失灵；DSH 对 Provider 配置返回 501，且读取 `models.json` 中密钥而 Pi 写入 `auth.json` 导致切运行时丢自定义凭据。

22. **`integrations-config.ts` 改 URL 遗留环境变量密钥与热更新边界不一致 `[待修 → C11]`**
    - 源码位置：`src/app/integrations-config.ts:595-980`、`src/app/bootstrap.ts:420-492, 614-655`
    - 机制：除 `aria2` 外其余 10 余个服务改写 `baseUrl` 且未传新密钥时仍继承环境旧密钥并发送到新地址；保存配置只热更新 `homelab`/`storage`，其余 Agent 侧工具实例长期固守启动快照。

---

## 三、HTTP、SSE、`/mcp`、CLI、TUI 与契约问题

### 1. HTTP、SSE 与 `/mcp` 边界

23. **Node 24 `req.on("close")` 提前中止 POST SSE 流、重放泄漏与断连崩进程 `[待修 → C12]`**
    - 源码位置：`src/delivery/http/listen.ts:161-166`、`src/delivery/http/protocol/sse.ts:279-300, 349-380, 464-571`、`src/delivery/http/routes/compat.ts:44-46`、`src/delivery/http/routes/provider.ts:391-440`
    - 机制：`toRequest` 监听 `req.on("close")` 在 POST body 读完时即触发 `abort()`，截断 `POST /v1/messages` 流式输出；`sessionLogStream` 重放遇到终态未提前返回导致泄漏订阅和 5 分钟定时器，且 `compat.ts` 传 `after = 0`；`ticketEventStream` 缺 `enqueue` 保护、4 条 SSE 流漏 `x-accel-buffering: no`；OAuth 登录 SSE 断连逃逸未捕获 Promise 拒绝。

24. **维护模式（`quiesce`）漏检、MCP 审批自毁、路径校验、OAuth 配对码与 Stdio 审批 `[待修 → C13]`**
    - 源码位置：`routes/storage.ts:81-124`、`routes/runtime.ts:22-72`、`routes/activity.ts:125-135`、`routes/mcp-approvals.ts:31-51`、`agent/control/mcp-approval-service.ts:205-267`、`routes/settings.ts:32-34`、`routes/capability.ts:48-57`、`routes/session-read.ts:171, 180`、`oauth/service.ts:299-311, 598-631`、`delivery/mcp/stdio.ts:25-34, 77-94, 124-140`、`routes/integrations.ts:129-141`、`routes/personal.ts:303-311`
    - 机制：
      - 4 条写路由漏 `quiescedWrite`；`resolveMcpApproval` 在 `isQuiesced()` 之前把记录改写为 `"executing"` 并永久标废为 `"failed"`。
      - `settings.ts` 对 `/v1/settings/permissions` 用 `startsWith`；`capability.ts` 在无 SSE `Accept` 时运行日志返回 404 违背文档；`oauth` 先耗配对码再校验 scope；`stdio` 缺 `fingerprint` 且确认令牌（5 分钟内存）与 MCP 审批（10 分钟落盘）TTL 不一致；`qbittorrent` 探测缺 `try/catch` 抛 500；`personal.ts` 把 JSON 解析错误包成 502；另有 `/mcp` 坏 JSON 未回 `-32700`、部分错误 JSON 缺 `ok: false`、未知子路径回 405 与异常未捕获 `decodeURIComponent` 细节一并归并至 `C13`、`C15`、`W02`。

### 2. CLI 与 TUI

25. **已于 Pi 批次修复的 CLI/TUI 问题 `[已完成 878f1f3, a40b193, 1709779, b0b31b9, 93a3a34, bf06328]`**
    - 已修：`thebe doctor` 读取 `config.runtime`；`thebe token` CLI 接线与 `show` TTY 检查；`thebe` 与 `tui` 共享全量启动选项与 `/quit`/`/exit` 停机清理；`Esc` 取消 `!command`；`models.json` `0o600` 与 Google `?key=` 编码。

26. **剩余 CLI / TUI 边界与薄交付细节 `[待修 → C14]`**
    - 源码位置：`src/delivery/cli/commands/dispatch.ts:163-186, 412-424`、`src/delivery/cli/args/parser.ts:14-33, 61, 328, 538`、`src/delivery/tui/chat/shell.ts:73-94`、`input-controller.ts:74-85, 100-107`、`src/delivery/tui/commands/system.ts`、`src/delivery/tui/commands/notifications.ts`、`src/delivery/tui/chat/bash.ts:44-55`
    - 机制：`session export --format both --out foo.jsonl` 会覆盖刚导出的 JSONL；`parsePairs` 在 `=` 优先于 `:` 时截断 `--header "Authorization: Bearer x=y"`；全局 `Esc` 在弹窗打开时误打断响应、`ctrl+t`/`ctrl+o` 双重绑定；`InputController.submit` 执行 `/quit` 后 `finally` 向已停止的 TUI 请求焦点/重绘；无代理本地命令中止返回 `cancelled: false`；`system.ts`/`notifications.ts` 直接绕过 `ThebeAgent` 写本地配置且存有未使用的死配置字段。

### 3. OpenAPI、文档、大文件债与仓库清理

27. **OpenAPI 缺口与 `CORE-PRODUCT-HTTP.md` 自相矛盾及架构守卫缺口 `[待修 → C15]`**
    - 源码位置：`src/delivery/http/openapi.ts`（5,345 行）、`src/delivery/http/router.ts:125-219, 282`、`docs/CORE-PRODUCT-HTTP.md`、`src/architecture.test.ts:14`、`src/app/integrations-config.ts:4`、`src/testing/web-compat/`、`thebe-agent-spec` worktree
    - 机制：`openapi.ts` 缺失大量已挂载路由、且存在状态码（如 `fork` 201 vs 200）、`streamResponse` 与包装字段漂移；`CORE-PRODUCT-HTTP.md` 残留 `ask | read-only | full-access` 等旧模式名与矛盾描述；`architecture.test.ts` 未把 `delivery/mcp/` 纳入检测、`src/app/` 直接依赖 `src/adapters/pi/config/provider-config.ts`；遗留未追踪目录 `src/testing/web-compat/` 与过期的 `thebe-agent-spec` worktree。大模块结构性拆分留作低耦合后续重构，不阻断高优 bug 修复。

---

## 四、内置 Lite Admin（`thebe-agent/web/`）问题与能力取舍

### 1. 发布门禁、工程与服务端配合

28. **发布门禁打包顺序与文档更新 `[部分修复 ce0d4de, e75ef43 → W01]`**
    - `ce0d4de` 已修复 `scripts/check-release.sh` 在冒烟测试前运行 `npm run build`；`e75ef43` 增加独立打包与 `check:pack`。
    - 剩余部分：`web/` 仍被排除在 `tsconfig.json` 之外，缺少 `web/tsconfig.json`、Release/CI TypeScript 检查、`oxfmt --check`（当前仍有 `docs/SANDBOX.md`、`vitest.config.ts`、`web/admin/shared/status.ts` 漂移）、`web/index.html` favicon 401 消除、`qrcode.mjs` 构建许可保留及 `docs/DEPLOYMENT.md` 文本细节对齐。

29. **服务端 Host 白名单、内置技能 404、静态路由安全及参数解码 `[待修 → W02]`**
    - 源码位置：`src/delivery/http/serve.ts:32-48, 61, 75-80`、`src/app/bootstrap.ts:90-114, 160-171, 747-763`、`src/delivery/http/routes/skills.ts:156-168`、`src/delivery/http/admin-web.ts:57-70, 108-119`、`web/admin/main.tsx` 登录页 HTTP 安全提示
    - 机制：`bootstrap` 合并 OAuth 域名后的 `allowedHosts` 未透传给 `serve.ts` 的 `withAdminWeb`/`withWebFrontDoor`；禁用 `builtin` skill 后 `getSkill` 查不到返回 404；`admin-web.ts` 对 `/` 先重定向再验 Host 且透出底层读取路径；跨多路由缺失统一的 `decodeSegment`；非环回 `http://` 登录缺提示。

### 2. 客户端状态管理、页面交互、响应式与双语

30. **`api.ts` 错误丢失、401 未登出、`localStorage` 崩溃风险与全局锁竞态 `[待修 → W03]`**
    - 位置：`web/admin/shared/api.ts:9-32`、`web/admin/shared/status.ts:24-31`、`web/admin/shared/locale.tsx:253-261`、`web/admin/main.tsx:90-157, 229-232, 265-267, 359, 432-440`

31. **全量刷新被离线 MCP 阻塞 15 秒+ 与 MCP 页健康状态/测试/删除错位 `[待修 → W04]`**
    - 位置：`web/admin/main.tsx:125`、`web/admin/shared/status.ts:56`、`src/adapters/mcp/registry.ts:20, 259-270`、`src/adapters/mcp/config.ts:159-205, 305`、`web/admin/pages/Mcp.tsx:57-76, 91-191, 293-322`

32. **定时任务与技能页表单校验、弹窗遮罩挡报错、并发串写与按钮竞态 `[待修 → W05]`**
    - 位置：`web/admin/pages/schedule-payload.ts:29-57`、`web/admin/pages/Schedules.tsx:52-63, 121-175, 212-348`、`web/admin/pages/Skills.tsx:34-63, 96-124, 170-245`

33. **推送、连接器定时器与空态缺失及总览状态点/重启反馈缺失 `[待修 → W06]`**
    - 位置：`web/admin/pages/Push.tsx:34-41, 190, 223-265`、`web/admin/pages/Connectors.tsx:14, 24, 43-49, 131, 141-202`、`web/admin/pages/Overview.tsx:33-47, 88-108, 157-164`、`web/admin/shared/types.ts:50-51`

34. **移动端弹窗溢出、中屏表格裁切、表单样式及 `zh-CN` 枚举翻译 `[待修 → W07]`**
    - 位置：`web/admin/admin.css:136-157, 531-577, 631-697, 1033-1116`、`web/admin/shared/locale.tsx:9-242`、`web/admin/pages/Mcp.tsx:104, 342`、`Skills.tsx:79, 166`、`Push.tsx:98`、`Connectors.tsx:31, 57, 95`、`Schedules.tsx:195`、`web/index.html`

35. **Lite Admin 前端测试缺失 `[待修 → W08]`**
    - 现状：`web/tests/` 仅有 `status.test.ts` 与 `schedule-payload.test.ts`；完全缺少 `api.ts`、`locale.tsx`、`schedule-payload` 边界、MCP 检查映射及 `admin-web` OAuth Host/脱敏回归测试。

36. **Lite Admin 运维边界内的合法增强项（严格不扩写聊天/审批）`[待修 → W09]`**
    - 合法补充（均存在对应后端 API）：维护模式（`quiesce`/`unquiesce`）开关、后台 Token 预算与 Eval Policy 表单、Core 默认设置与运行时切换（`dsh`/`pi`）、Overview 展示 `health.sources`/`health.push` 异常及 `/v1/audit` 只读查询。
    - 明确不做：会话/历史、媒体/下载/文件、Tickets/Decisions/Activity/实时审批队列、IM 发消息、17 项厂商集成配置面板。
