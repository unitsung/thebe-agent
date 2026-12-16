# `thebe-agent` 与 Lite Admin 剩余问题 Spec 及 TDD 任务切分

本计划将 2026-12-15 的只读审计结论拆分为可在 TDD 前独立评审与逐卡落地的任务卡片。当前最新进度已推进至 `dev` 分支 **`e6925c6`**（已按 TDD 完成 **`C01`–`C14`** 与 **`W01`–`W02`**；详见交接文档 [HANDOFF.md](HANDOFF.md) 与进度台账 `.audit/core-web-fixes-1215.tsv`）；此前完成的 Pi、通用安全、CLI/TUI 修复与完整原分析报告分列于 [BASELINE.md](BASELINE.md) 与 [ANALYSIS.md](ANALYSIS.md)。

> **交接入口：** 下一位接手者请先读 [HANDOFF.md](HANDOFF.md) 与 [RULES.md](RULES.md)，从 **`C15`** 继续（`C13` 与 `W02` 前置已全部完成）。

## 把一张卡交给模型

从 `thebe-agent` 仓库开始，先读 [RULES.md](RULES.md)，再读对应任务卡片，只完成该卡要求，按 AC 编号提供红灯复现和绿灯验证证据后停止并本地提交，不顺带改其他卡。

```bash
spec=docs/specs/audit-2026-12-15
cat "$spec/RULES.md"
printf "\n"
cat "$spec/tasks/C01.md"
```

## 轨道划分与当前策略

- **Track C（Core、并发、持久化与交付协议 — 非 DSH，优先修复）：** `C01`–`C15`，不修改 `src/adapters/dsh/`。
- **Track W（Lite Admin `web/` 与配套 Web 接口）：** `W01`–`W09`，紧随基础运维与门禁安全落地。
- **Track D（DSH 运行时独立任务 — 暂缓，待评估去留）：** `D01`–`D06`，保留完整设计与验收标准，仅在确认保留 DSH 后执行。
- **整库总验收：** `V01`。

## 执行顺序与依赖关系

### Track C — Core 与交付协议（非 DSH）

| 优先级 | 状态               | 卡片                                                                                  | 前置                                                      | 核心交付                                                                |
| ------ | ------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| P0     | 已完成 (`ae7420f`) | [C01 pipelineBook 动态解析 FilesProvider](tasks/C01.md)                               | 独立                                                      | 消除引导启动下文件落盘 `TypeError`                                      |
| P0     | 已完成 (`789b610`) | [C02 驻留自主轮次强制 nonInteractive 与后台禁写](tasks/C02.md)                        | 独立                                                      | 阻断外部事件借 `bypassPermissions` 自动写操作                           |
| P1     | 已完成 (`655b51b`) | [C03 runPrompt 锁、requestStop 与 pausedForPerson 并发修复](tasks/C03.md)             | `C02`（共用 `context.ts` 时顺延以免冲突，可独立逻辑验证） | 精确释放锁/非交互标记，移除全局停机回调覆盖                             |
| P1     | 已完成 (`38dfd4c`) | [C04 session-registry 单飞/读隔离与元数据串行落盘](tasks/C04.md)                      | 独立                                                      | `openSession` 单飞、安全 `readMessages`、按会话串行 `updateMeta`        |
| P1     | 已完成 (`7e7492c`) | [C05 重启恢复与队列防丢（Goals / TicketRecovery / Advancer / Devices）](tasks/C05.md) | 独立                                                      | 保留用户取消状态、等 `ticketRecovery`、`advancer` 重试、安全加载设备    |
| P1     | 已完成 (`d4a5c6b`) | [C06 TicketStore prune 保护、Schedule 记账与消除读时写](tasks/C06.md)                 | `C05`                                                     | 保护未终态 Ticket、定时即建 Ticket、读路径无写入副作用                  |
| P1-P2  | 已完成 (`436f453`) | [C07 Eval 超时中断、ctx.active 隔离、testModel 与审计隔离](tasks/C07.md)              | `C03`                                                     | Eval 超时不孤儿化、独立 `/mcp` 运行计数、`audit.jsonl` `0o600`/轮转     |
| P1     | 已完成 (`ed9b666`) | [C08 bootstrap 动态句柄与 quiesce/热切换资源清理](tasks/C08.md)                       | 独立                                                      | 修复 `runtime`/`agent`/`model` 过时引用及定时器/监视器泄漏              |
| P1-P2  | 已完成 (`374e491`) | [C09 IM 流式 followUp 与 QQ/WeChat/Telegram/Feishu 可靠性](tasks/C09.md)              | `C03`                                                     | 不再错回上一轮文本，修复多端断连与游标事故                              |
| P1     | 已完成 (`9e936dd`) | [C10 只读 subagent 去 bash 与外部 MCP 接入](tasks/C10.md)                             | 独立                                                      | 只读专家禁掉 `bash`，子代理按策略使用 `.thebe/mcp.json`                 |
| P1     | 已完成 (`693c0e5`) | [C11 integrations-config 声明式收口与旧密钥隔离](tasks/C11.md)                        | 独立                                                      | 统一清理改 `baseUrl` 后的旧环境密钥并收敛配置表                         |
| P1     | 已完成 (`d99b6d0`) | [C12 HTTP POST SSE 中止、重放泄漏与 OAuth 断连崩溃修复](tasks/C12.md)                 | 独立                                                      | 修复 `listen.ts`/`sse.ts`/`compat.ts`/`provider.ts` 流式缺陷            |
| P1     | 已完成 (`c0d5b74`) | [C13 HTTP 维护模式校验、OAuth 配对、Stdio 审批与边界修复](tasks/C13.md)               | 独立                                                      | 补 `quiescedWrite`、MCP 审批状态保护、精确路由、配对校验及头清洗        |
| P1-P2  | 已完成 (`16ef16b`) | [C14 CLI export 防覆盖、parsePairs 与 TUI 剩余细节修复](tasks/C14.md)                 | 独立                                                      | 修复 `session export --format both`、`--header` 冒号切分与 TUI 残余问题 |
| P1-P2  | **待执行**         | [C15 OpenAPI、HTTP 文档一致化、架构测试与遗留清理](tasks/C15.md)                      | `C13` `W02`（均已就绪）                                   | 补全 `openapi.ts`、消解文档矛盾、覆盖 `delivery/mcp`、抽离共享配置      |

### Track W — Lite Admin (`web/` 与配套 Web 接口)

| 优先级 | 状态               | 卡片                                                                   | 前置                                | 核心交付                                                                                  |
| ------ | ------------------ | ---------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------- |
| P1     | 已完成 (`3ab41ed`) | [W01 web TypeScript 编译门禁、发布脚本文案与 Favicon](tasks/W01.md)    | 独立                                | `web/tsconfig.json`、接入 `typecheck`/CI、`format:check` 清漂与 `docs/DEPLOYMENT.md`      |
| P1     | 已完成 (`e6925c6`) | [W02 Web Host 白名单、禁用 builtin skill 404 与静态安全](tasks/W02.md) | 独立                                | 透传 OAuth `allowedHosts`、修 `skills.ts` 404、修 `admin-web` 与 `decodeSegment`          |
| P1     | **待执行**         | [W03 API 状态码保留、401 自动登出与会话锁复位](tasks/W03.md)           | `W01`                               | `AdminApiError`、`cache: "no-store"`、401 清状态、`logout` 清理与 `ErrorBoundary`         |
| P1-P2  | **待执行**         | [W04 解除离线 MCP 全量阻塞与 MCP 页面健康状态修复](tasks/W04.md)       | `W03`                               | 非清单操作跳过全量刷新、显示实时探测健康、识别失败探测、禁用只读删除                      |
| P1-P2  | **待执行**         | [W05 Schedules 与 Skills 表单校验、弹窗报错与竞态修复](tasks/W05.md)   | `W03`                               | `cron`/`interval` 互斥、校验 `startAt`、内联报错、`open()` 序号守卫、禁重复点按           |
| P1-P2  | **待执行**         | [W06 Push、Connectors 与 Overview 状态和报错反馈修复](tasks/W06.md)    | `W03`                               | `Push` `NaN` 修复、`Connectors` 过期清理与类型化、`Unavailable` 空态、`Overview` 健康露出 |
| P1-P2  | **待执行**         | [W07 响应式布局、表单样式与完整双语枚举修复](tasks/W07.md)             | `W01`                               | 移动端弹窗限制宽度、中屏表格滚动、`.check` 样式、补全中文枚举与占位符                     |
| P2     | **待执行**         | [W08 Lite Admin 前端与 Web 后端回归测试补全](tasks/W08.md)             | `W02` `W03` `W04` `W05` `W06` `W07` | 新增 `api`/`locale`/表单边界及 `admin-web` OAuth Host 单元测试                            |
| P2     | **待执行**         | [W09 Lite Admin 运维边界内的最小管理表单增量](tasks/W09.md)            | `W03` `W06` `W07`                   | 维护模式开关、Token 预算与策略、Agent/权限/运行时设置、只读 Audit 查询                    |

### Track D — DSH 独立修复任务（暂缓，等决定保留或裁撤 DSH 后认领）

| 优先级 | 卡片                                                                | 前置           | 核心交付                                                                      |
| ------ | ------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------- |
| P0     | [D01 DSH bundle 安装补充 --ignore-scripts](tasks/D01.md)            | 待决定保留 DSH | 防止 `npm install` 执行任意包生命周期脚本                                     |
| P0     | [D02 DSH tool/result、落盘转录与导出脱敏](tasks/D02.md)             | 待决定保留 DSH | 对齐 `AGENTS.md:75`，杜绝密钥泄出转录与 SSE                                   |
| P0     | [D03 DSH 无参审批边界与运行时命令/网络对齐](tasks/D03.md)           | 待决定保留 DSH | 消除死哈希键并明确 DSH 原生工具边界策略                                       |
| P1     | [D04 DSH 空会话误标恢复、abort 竞态与转录恢复](tasks/D04.md)        | 待决定保留 DSH | 修复 `#resumePending`、`#active` 并发清理与 `#seenEvents`/token 计数丢失      |
| P1     | [D05 DSH 外部 MCP 单点隔离与子进程泄漏修复](tasks/D05.md)           | 待决定保留 DSH | 单服务器失败隔离、建错与 `suspend()`/`credentialsChanged()` 清理              |
| P1-P2  | [D06 DSH MCP 超时与权限取消、cost 统计及凭据双轨修复](tasks/D06.md) | `D04` `D05`    | 对齐 10m TTL 与权限撤销、估算 `cost` 激活预算、统一 `auth.json`/`models.json` |

### 整库验收

| 阶段 | 卡片                                          | 前置               | 核心交付                                                             |
| ---- | --------------------------------------------- | ------------------ | -------------------------------------------------------------------- |
| 验收 | [V01 全量回归与 Web 实测总验收](tasks/V01.md) | 选定轨道卡片完成后 | 全量测试、双类型检查、格式 lint、`check-release.sh` 与真实浏览器检查 |

## 建议推进节奏

1. Track C 与 Track W 的当前推荐推进顺序：先做 **`C15`**（`C13` 与 `W02` 前置均已在 `e6925c6` 就绪），随后顺序完成 **`W03` → `W04` → `W05` → `W06` → `W07` → `W08` → `W09`**，最后执行 **`V01`** 总验收。
2. 如后续决定**砍掉 DSH**，可直接删除 `src/adapters/dsh/` 并关闭 `D01`–`D06`；如决定**保留 DSH**，优先先做 `D01` 与 `D02` 两个 P0 安全卡片。
