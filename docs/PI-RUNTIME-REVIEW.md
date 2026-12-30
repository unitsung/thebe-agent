# Pi 运行时评审与迁移建议

2026-12-30 · Core `0.2.0` 开发工作区，基于 `788fd4e` · 未发布

**四项缺陷已修复。** 已采用 Pi 公开接口，接入受限补证、嵌套调用追踪和响应统计。跨会话任务、审批、外部写入验证和预算仍由 Thebe 负责。依赖和版本保持不变。

## 本轮验收结果

下表记录修复后的行为。后文保留评审时的复现数据和原始建议，便于核对哪些方案已经实施。

| 项目           | 实现与验证                                                                                                                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 独立分支       | [分支测试](../tests/adapters/pi/session/pi-session.test.ts)覆盖磁盘、内存和单会话覆盖全局存储设置。父、子文件均只包含共享历史和各自后续消息。未改写历史文件                                                                                                                             |
| 费用           | [实际 Pi 条目测试](../tests/adapters/pi/session/usage.test.ts)中 A、B 分别记 10 个输入 token 和 0.10 美元。重复提交、继承历史、混合定价和重开账本复验通过。没有来源的用量归到 unknown，旧账未重算                                                                                       |
| 压缩           | [当前分支测试](../tests/adapters/pi/session/compaction.test.ts)覆盖 ISO 时间、旧毫秒值、无效日期、切换分支和模型预留量。磁盘冷恢复时间与文件一致                                                                                                                                        |
| 工具           | [声明检查](../tests/adapters/pi/session/tool-search.test.ts)用于首轮提示和显式检索。不合法的参数不出现在模拟模型的请求里。脚本子调用通过 `parentToolCallId` 关联开始、结束、策略检查和审批事件。仅 `agent_settled` 结束会话请求                                                         |
| SDK            | [加载器](../src/adapters/pi/sdk/load-pi.ts)删除两项未用绑定，余下 17 项中 14 项使用公开导出。包管理使用公开入口。修正 API 密钥登录的 SDK 方法名与请求头空值处理。[资源释放](../tests/adapters/pi/lifecycle.test.ts)区分最终退出、临时暂停和调用方注入的资源                             |
| Goal 和 Ticket | [评审器](../src/agent/orchestration/executors/runner.ts)按行读取证据。通过但证据为空或无效时，用 `agent_before_settle` 补答一次。只允许引用已有观察，禁用工具。取消、待处理输入、轮次或预算不足时跳过。正常通过和阻塞不追加调用。一次迭代内连续两次缺证据，实测以 `max_iterations` 结束 |
| 运行观测       | [响应统计](../src/adapters/pi/session/provider-activity.ts)只记录当前会话的响应数、HTTP 错误数、限流数、最近状态和首段可见文本耗时。资源重载不重复计数。终端 `/usage` 经 PTY 和模拟模型复验，未保存请求头或正文                                                                         |

**故障试验和接入决定**

- 在独立进程和临时 SQLite 上强杀、重开，使用相同提交 ID 并重复发信号。模拟只读工具批准时执行 1 次，拒绝、超期、撤权和目标变化时均执行 0 次。执行中强杀后未自动重放。第二个进程可同时打开同一数据库。未试验并发写入或真实外部副作用。引入 Durable 前仍需单一写入者和恢复协议。
- [Jev](https://typesafe.ai/blog/introducing-system-one-models-and-jev) 是 Pi 支持的决策模型之一。[Pi 路由示例](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/examples/extensions/jev-router.ts)用它判断任务复杂度，再选择规划模型。Thebe 的[事件评估](../src/agent/events/eval/service.ts)仍由原有评估器判断规则、意图和理由。
- 用 Pi 的 `typesafe/jev-latest` 接口逐条询问两条规则。对合成容器事件运行 9 个离线场景，模拟 HTTP 响应、评估模型回复和接单回调。两路独立运行，覆盖一致、漏报、误报、命中不同规则、观察模式、评估失败、断网、缺答和概率越界。现有评估器的决定和接单次数均与单独运行一致。对照时需按规则 ID 比较，观察模式看 `wouldAccept`，缺答或越界记为不可用。没有调用线上模型，尚未测量准确率、时延和成本。
- 在 Core 端用真实待审批请求验证只读收件箱投影。只取 ID、时间与状态，拒绝后待办消失，文件未写入。未启动 Roam 服务或向其传输数据。
- 保留 Pi 内置的 Code Mode 调用提示与待连接命名空间。静态 MCP 配置仍使用原有重载机制，未将权限变更交给 `mcp_servers_change`。

**复验环境** Linux、Pi 1.12.0、Node.js 26.15.1。另以 Node.js 24.24.0 复跑构建后的模拟模型对话与分支读写。可用以下命令重跑仓库内验证。联网测试需要访问公开服务，Linux 沙箱用例要求宿主机具备相应依赖。

```bash
npm run typecheck
npm run lint
npm run build
npm test -- --maxWorkers=2
THEBE_MCP_LIVE=1 THEBE_SERVICE_API_LIVE=1 npm test -- tests/plugins/integrations/{mcp,service-api}/live.test.ts
```

## 版本和能力边界

[依赖锁](../package-lock.json)中的 coding-agent、agent-core、ai、mcp、codemode、tui 已在 12 月 26 日随 `2e04536` 从 1.10.0 升到 1.12.0。核对 npm 的 latest 和 [Pi 发布记录](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md)，12 月 25 日发布的 1.12.0 仍是本次评审的稳定版。此前 1.11 已带来决策模型和图像模型配置、`directCallError` 与 `ModelRuntime.dispose()`。

| 接口                                                                                                                      | 对照结果                                                                                                                                                                                                                                | 对 Core 的含义                                                              |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [Coding Agent 扩展](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/extensions/types.ts) | 按 `ExtensionAPI.on` 事件名去重，1.10 和 1.12 都是 41 个。评审时 [main 快照](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/types.ts)的此文件与 1.12 相同 | 现有适配器即可使用。事件名相同仍须核对触发时机与返回值                      |
| [Agent Core](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts)                               | `prepareRequest`、`finishTurn`、`beforeToolCall`、`afterToolCall` 在底层循环工作                                                                                                                                                        | 当前由 Coding Agent 驱动。用上层扩展接入，避免再创建一个循环、重复执行审批  |
| [Durable](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/harness/types.ts)                        | 三组钩子从 1.10 的 9 个到 1.12 的 10 个，新增 `onRunEnd`                                                                                                                                                                                | 需要独立的 Harness、任务和存储。现有 AgentSession 无法直接注册这组钩子      |
| [Roam](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/README.md)                                             | 使用 Durable 的独立应用，有自己的服务端、会话工作进程和插件                                                                                                                                                                             | 借鉴收件箱、按场景提供工具、子任务回报。保留现有 HTTP、ACP、TUI 和 App 协议 |

## 修复前的四项偏差

实验环境为 Linux、Node.js 26.15.1、Pi 1.12.0。使用临时目录、模拟模型和构造的用量数据。以下是实际观察和后续验收条件，未访问真实 NAS 或计费账号。

### 1. 独立分支会改变仍在使用的父会话

[会话服务](../src/agent/conversation/sessions/service.ts)默认要求独立子会话。[适配器的热分支路径](../src/adapters/pi/runtime.ts)在父对象上调用 `createBranchedSession(leaf)`。[Pi 的实现](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts)会原地切换管理器的 ID、文件和索引。内存路径也会切换 ID，随后 Core 只复制消息，丢失其他类型的条目。

复现时创建持久化父会话并发送 `common`，默认 fork 后分别通过原父句柄和新子句柄发送 `only-parent` 和 `only-child`。关闭后用 Pi 读取两个文件。

| 检查位置       | 实际用户消息                    | 独立分支应有的消息  |
| -------------- | ------------------------------- | ------------------- |
| 父文件全部记录 | common                          | common、only-parent |
| 子文件全部记录 | common、only-parent、only-child | common、only-child  |
| 子文件当前分支 | common、only-child              | common、only-child  |

建议复用冷分支的做法，用独立管理器打开父文件，在副本上分支。内存会话用保留条目语义的独立快照。只在显式 `branch_in_place` 时共用会话树。验收要覆盖选定历史节点、热会话、冷恢复、内存和磁盘。核对两侧 ID、所有条目、当前分支、压缩与标签，释放任一句柄后另一侧仍能继续写入。既有异常文件只读检查，避免自动搬动历史记录。

### 2. A20 会把多模型用量归给最后一个模型

[用量服务](../src/agent/observability/usage/tokens.ts)用会话总量差值配上结束时的 `currentModel()`。在同一统计区间用 Pi 的 `appendUsage` 给 A 和 B 各记 10 个输入 token、0.10 美元。Pi 合计 20 个、0.20 美元，Core 全部记给 B。按模型兜底定价时，归属错误还可能影响预算估算。

建议由适配器按 [Pi 会话条目](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/agent-session.ts)输出新增用量，覆盖助手消息、工具结果、独立 usage、压缩和分支摘要。无来源的费用单列为未知。Core 只接收中立字段，在同一事务保存消费游标和账目。fork 时继承部分作为基线，父会话转记的子任务用量只计一次。旧账保留原精度。验收要对齐逐模型金额与总额，覆盖切换、重试、重启、重复读取、子任务和月度提醒。

### 3. 恢复后最近压缩时间可能为空

用 Pi 的内存管理器写入压缩条目，再创建新的 [会话包装器](../src/adapters/pi/session/wrap-session.ts)。Pi 时间戳是 ISO 字符串，当前代码只接受数字，得到 `lastCompactedAt = undefined`。实时事件缓存可能掩盖此问题。

建议从当前分支读取最后一条有效压缩记录，兼容旧毫秒数、忽略无效日期，切换分支时清除旧缓存。接近阈值的提示应参考实际压缩设置。验收包括冷恢复、切换到未压缩分支、关闭自动压缩和压缩失败。[产品会话摘要](../src/agent/conversation/auto-summary.ts)服务于用户浏览，单独保留。

### 4. A18 工具检索缺少参数声明检查

将相同的三个延迟工具交给 [Thebe 检索](../src/adapters/pi/session/tool-search.ts)和 [Pi 检索](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/extensions/tool-search/index.ts)，记录激活的工具。

| 查询                             | Thebe         | Pi            | 判断                                          |
| -------------------------------- | ------------- | ------------- | --------------------------------------------- |
| `photos`                         | immich_search | immich_search | 均符合预期                                    |
| `analyze image describe picture` | 无            | arcane.images | Thebe 避免把图片理解错配到容器镜像            |
| `broken_param`，属性名含空格     | broken_param  | 无            | Pi 的 `isMcpInputSchemaDeclarable` 返回 false |

建议保留相关性门槛及每轮清理逻辑。显式检索和首轮提示共用 Pi MCP 的参数检查，再比较中英文、精确名称、无结果与慢连接场景。此次仅验证工具激活差异，未观察到实际服务商拒绝或越权。声明限制只影响直接暴露，工具能否执行仍须逐次核准。

## 现有 SDK 可以接入的 41 个事件

按 [扩展契约](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/extensions.md)归组。部分事件已通过会话订阅消费，同一事实只采集一次。

| 事件                                                                                                                                               | 当前用途和建议                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `before_agent_start`、`context`、`context_with_system`                                                                                             | 继续按请求选择工具，用 [context 过滤过期工具结果](../src/adapters/pi/session/stale-tool-results.ts)。仅当确实需要同时处理系统提示和消息时使用后者，避免重复注入记忆                                                                                                                                                        |
| `tool_call`、`tool_result`、`tool_execution_start`、`tool_execution_update`、`tool_execution_end`                                                  | 保留[本地工具审批](../src/adapters/pi/session/open-session.ts)和 [MCP 调用拦截与脱敏](../src/adapters/pi/session/mcp-extension.ts)。同时传递 `toolCallId` 和 `parentToolCallId`，关联 Code Mode 下的子调用、审批、耗时和失败分类。未知工具或非法参数可能到不了调用钩子，拦截或中止也可能没有结果钩子。结束时清理未闭合记录 |
| `agent_start`、`turn_start`、`turn_end`、`agent_end`、`agent_before_settle`、`agent_settled`                                                       | 保留自动重试后才结束请求的行为。统一 [事件映射](../src/adapters/pi/session/map-events.ts)与包装器的结束判断。试用 `agent_before_settle` 做一次缺失证据检查，仅当允许继续、无待处理输入、有预算且未取消才请求再跑一轮                                                                                                       |
| `message_start`、`message_update`、`message_end`                                                                                                   | 复用现有流式输出。最后一条文本可能被截断，不能据此关单或确认写入                                                                                                                                                                                                                                                           |
| `session_before_compact`、`session_compact`、`session_compact_failed`                                                                              | 记录压缩原因、时间和错误类别。保留 Pi 原生压缩策略，避免二次总结和重复计费                                                                                                                                                                                                                                                 |
| `session_start`、`session_info_changed`、`session_before_switch`、`session_before_fork`、`session_before_tree`、`session_tree`、`session_shutdown` | 用于清理缓存、同步展示和释放监听器。直接操作 SessionManager 的路径仍须显式维护状态，不能假设全部触发扩展事件                                                                                                                                                                                                               |
| `project_trust`、`resources_discover`、`mcp_servers_change`                                                                                        | 维持显式资源清单。试验按服务器刷新工具目录，对比[当前会话重载](../src/agent/extensions/service.ts)。还须证明静态配置变更、移除和故障恢复均生效                                                                                                                                                                             |
| `model_select`、`thinking_level_select`、`cache_warming_decision`                                                                                  | 同步模型展示，受限预算下评估禁用预热。费用归属使用实际用量条目                                                                                                                                                                                                                                                             |
| `before_provider_request`、`before_provider_headers`、`after_provider_response`、`provider_stream_event`                                           | 只采集白名单指标，如状态码、重试次数和首字延迟。禁止保存原始头、请求体、响应体和流片段                                                                                                                                                                                                                                     |
| `input`、`user_bash`、`ui_prompt_start`、`ui_prompt_end`                                                                                           | 限交互层使用。HTTP、ACP、定时任务仍经统一入口做权限与沙箱检查                                                                                                                                                                                                                                                              |

### 能删减的旧代码和需要保留的差异

- **减少内部路径依赖。** [loadPiSdk](../src/adapters/pi/sdk/load-pi.ts) 通过 14 条内部路径组装 19 个绑定。本地逐项比较，15 个与 [Coding Agent 公开入口](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/index.ts)的对象引用相同，`mcpNamespace` 另有 pi-mcp 公开导出。优先迁移这 16 个，删除无调用的加载项。单独验证 `createDefaultMcpTransport`、`isMcpToolName`、`loadExtensionFromFactory`。保留延迟加载，核对 Node 24/26、安装包启动、认证和扩展加载。
- **明确共享资源的所有者。** 目前多个会话共享 ModelRuntime。可在最终关闭时等待自建实例的 `dispose()`，由注入方管理外部实例。单会话回收、临时暂停或重载期间保持共享实例可用。验证并发会话和凭据写入完成后再退出。
- **让 Pi 处理工具可见性。** 复用 `getPendingNamespaces` 区分连接中和无匹配，用 `directCallError` 指引模型切换到 Code Mode。内置 Code Mode 已使用待连接列表，只需补齐 Thebe 自定义检索缺失的提示。`prepareLoadout` 的 `hiddenDeclarations` 仍允许调用，`reachesTools` 只描述可达范围。直接调用、脚本内调用和审批返回后都要检查最新策略、目标和参数。
- **缩小 Goal 的单轮控制范围。** [消息入口](../src/agent/conversation/prompt-runner.ts)已有 steer 和 followUp，继续交给 Pi 调度。单轮补证先用现有 SDK 试验，不与外部重试同时启用。[看门狗](../src/agent/orchestration/watchdog.ts)仍需处理完全无响应、跨进程恢复、人工暂停和子任务超时。
- **决策模型旁路对照已接入。** 通用模型模式用一次无工具调用返回逐规则布尔值，缺答、格式错误或截断都记为不可用。原生模式按概率对照。两种模式独立选择、分开统计。 [Pi 适配器](../src/adapters/pi/classify.ts)按提供商和模型 ID 调用 [决策模型](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/models.md#use-decision-models)。[对照服务](../src/agent/events/eval/classifier.ts)在决定落盘后逐条核对规则，独立保存结果。可在 Web 启用和查看差异，详见[接口和数据范围](CORE-PRODUCT-HTTP.md#optional-classifier-comparisons)。[原评估器](../src/agent/events/eval/assess.ts)仍负责意图、理由与规则判断。实际漏报和误报需要带人工标签的样本验证。

## Durable 试验和 Roam 取舍

[Durable 文档](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/README.md)将 API 标为实验性。若继续试验，使用独立进程、独立目录和固定版本，先跑只读工具。保持 [AgentRuntime](../src/agent/runtime/interface.ts) 为唯一产品边界，Pi 类型留在适配器内。

| 钩子                                                      | 可试验的用途                                 | 限制                                                                                                                   |
| --------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `beforeTool`、`afterTool`                                 | 挂起、等待审批信号、拒绝或放行，归类执行结果 | 每次唤醒可从头检查，问题键绑定最终参数、资源、调用和策略版本，截止时间用 `memo` 固定。执行前再次校验，防止后续钩子改参 |
| `beforeRequest`、`beforeProviderRequest`、`afterResponse` | 控制单次请求上下文，记录模型与错误类别       | 重试可能重复触发。禁止在此扣款、发通知或执行外部操作                                                                   |
| `onYield`、`afterTools`、`afterRun`                       | 等待验证子任务，决定是否补证，执行只读复查   | 子任务可能延迟收尾。限制次数、费用和截止时间，取消后不得继续                                                           |
| `onRunEnd`                                                | 记录已回答或未回答等终态指标                 | 提交后异步通知，进程提前退出可能丢失且无补发。审批回执和预算账本需独立持久化                                           |
| `beforeCompact`                                           | 验证压缩前保留未决任务的引用                 | 工单状态和审批事实由 Core 保存，恢复时重新读取                                                                         |

**已验证的范围。** 用 `pi-durable@1.12.0`、SQLite、模拟模型和一个计数的只读工具。等待工具进入 sleeping 后正常关闭 Harness，重开同一数据库，以相同 `requestId` 再次提交，随后发送审批信号。

| 信号 | 返回同一提交 ID | beforeTool 次数 | 工具执行次数 | onRunEnd 次数 |
| ---- | --------------- | --------------- | ------------ | ------------- |
| 拒绝 | 是              | 2               | 0            | 1             |
| 批准 | 是              | 2               | 1            | 1             |

两次提交都以 `done` 结束，它只表示模型完成应答。工具结果须独立核实。实验未覆盖强杀、网络超时和真实副作用。相同请求 ID 只验证提交去重。外部写入继续使用 A17 的回执、结果未知标记和复查机制，禁止为非幂等写入设置 `replay: "safe"`。

**进入产品前的条件。** 每份存储只有一个写入者，TUI、ACP 和服务进程不能各自打开它调度任务。下一轮模拟强杀、重复信号、撤销、过期、改参、权限变更、并发写入者和工具已执行但回执未落盘。过期或越权执行次数必须为零，结果未知时停止自动重试。若无法保证唯一写入者或回退到现有执行器，终止试验。

**Roam 暂缓整体接入。** [Roam 插件机制](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/docs/harness.md#hooks-while-held)可以按当前对象增减工具和钩子。移除对象可能同时移除守卫，因此持久授权必须留在 Core。可先将待办 ID、状态和时间映射成只读收件箱，审批仍回到 Thebe。另有运行时差异，[Roam 包](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/package.json)要求 Node.js 至少 26.15.1，[Core 镜像](../Dockerfile)使用 24.24.0。

## 评审时建议的实施次序

1. **单独修复分支隔离。** 先在 [Pi 会话测试](../tests/adapters/pi/session/pi-session.test.ts)加入双文件回读用例，再改管理器的使用方式。避免与依赖升级耦合。
2. **分别修复用量、压缩和工具声明。** 复验 A20 的逐模型金额、A18 的直调与脚本权限，以及历史会话恢复。原 Phase 2 验收只覆盖当时的用例。
3. **收敛 SDK 依赖。** 迁移公开导出，补资源释放与运行结束测试。单轮补证、慢连接提示和决策模型试验各自可关闭，对比原路径的正确率、时延与成本。
4. **单独决定是否引入 Durable。** 先做只读故障注入。若通过，再在 ADR 中决定任务归属、数据迁移和回滚方案。现阶段沿用现有主会话、子任务和审批实现。
