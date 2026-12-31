# Thebe Agent 与 Relay 路线图

**当前开发版本 `0.2.0`** · 2026-12-30 更新 · [已发布版本](CHANGELOG.md) · [版本规则](agent.md)

**Phase 2 功能开发 · DONE（6/6）**。A15–A20 均已实现并通过本地功能验收。真实环境验证[单独跟踪](#phase2-field)。

12 月 29 日原计划含 17 项任务（12 项 P1、5 项 P2），其中 **12 项 DONE，5 项待补验**。44 条验收标准中，39 条已核实。剩余 5 条分别属于 [X06 真机](#x06)、[A13 Sonarr](#a13)、[R01 审批额度](#r01)、[A11 读取性能](#a11) 和 [A09 发布复核](#a09)。国内外通知实收是追加需求，单独跟踪。

| 状态与后续工作  | 任务                                                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 本地回归 · DONE | [X04 维护补发](#x04) · [A05 设备记录](#a05) · [A06 旧客户端](#a06)                                                                 |
| Phase 2 · DONE  | [A15 通知验收](#a15) · [A16 巡检诊断](#a16) · [A17 故障复查](#a17) · [A18 MCP](#a18) · [A19 运维报表](#a19) · [A20 模型费用](#a20) |
| 取得授权后实测  | [通知渠道](#channels) · [X06 真机](#x06) · [A13 Sonarr](#a13)                                                                      |
| 有数据再决定    | [R01 审批额度](#r01) · [A11 读取性能](#a11)                                                                                        |
| 正式发布时核对  | [A09 版本与回退](#a09)                                                                                                             |

`DONE` 表示所列功能已实现并通过对应环境的验证。正式发布状态见[版本与回退](#a09)。任务编号沿用原计划。A 由 Agent 负责，R 由 Relay 负责，X 需要两端联调。勾选表示已有对应环境的验证记录或已明确产品限制。复验时按编号更新结果，用提交和构建摘要区分同号构建。

## Pi 运行时评审 · 四项修复 DONE

12 月 30 日完成 [Pi 1.12 评审和实施验收](docs/PI-RUNTIME-REVIEW.md)。以下项目单独跟踪，不计入原计划完成数。

- [x] 独立分支已隔离。[历史节点回归](tests/adapters/pi/session/pi-session.test.ts)覆盖内存和磁盘。父子继续写入后分别回读全部条目和当前分支，无串写。
- [x] [A20](#a20) 按新增条目和模型记账。[费用回归](tests/adapters/pi/session/usage.test.ts)覆盖重复提交、恢复、分支继承、子会话重复记账和混合定价。
- [x] [压缩状态](tests/adapters/pi/session/compaction.test.ts)按当前分支恢复时间并读取模型设置。冷恢复、切换分支、旧时间戳和关闭压缩均已复验。
- [x] [A18](#a18) 检索与首轮提示复用 Pi 的参数声明检查。[模拟模型请求](tests/adapters/pi/session/pi-session.test.ts)与[检索测试](tests/adapters/pi/session/tool-search.test.ts)验证了过滤、权限和相关性。

## First priority: programmatic tool calling (PTC)

Start with the Agent's read-only `media_check` in Code Mode. Verify library
lookups, authorized indexer searches and Core job receipts without extra MCP
servers. [Mediary](docs/MEDIARY.md) adds tracking and aired gaps. [Cue](docs/CUE.md)
adds version selection and transfer receipts. Verify selection, approval and
submission to one backend. Check remote files separately from library visibility.
Keep the workflow independent of client releases and the shared Main Session.
The read-only inspection benchmark below is a control for orchestration cost.

- [x] SDK 加载器删除两个无调用的绑定，其余 17 项中 14 项改用公开接口，包管理也使用公开入口。Node.js 24.24.0 和 26.15.1 均用构建产物完成模拟对话和分支回读。[最终退出](tests/adapters/pi/lifecycle.test.ts)释放自建模型运行时，暂停期间保留。

- [x] [Goal 和 Ticket 评审](src/agent/orchestration/executors/runner.ts)在声称通过却缺少证据时最多补答一次。已验证补答禁用工具，预算不足不补答，证据仍为空不通过。
- [x] Code Mode 的调用、审批和拒绝事件保留父调用 ID。终端 `/usage` 显示[当前会话响应统计](docs/CORE-WEB-TUI.md)。真实终端与模拟模型已复验。

- [x] [事件评估旁路对照](docs/CORE-PRODUCT-HTTP.md#optional-classifier-comparisons)默认关闭。Web 支持通用对话模型和原生决策模型，按模式分别统计逐规则差异。Linux 上使用 Node.js 24.24.0 和 26.15.1 从构建产物调用 Pi 1.12 的 Jev 接口，用模拟 HTTP 响应验证了规则差异、用量、重启回读与去重。工单和权限继续使用原评估结果。
- [ ] 使用经授权的脱敏样本和真实决策模型，人工复核逐规则漏报、误报，测量耗时与费用。当前没有启用自动初筛。

**隔离实验已完成。** Durable 测过强杀和重复信号。第二个写入进程仍能打开同一个库，暂缓接入。Roam 只验证了待办投影。两者均未接管产品流程。

## 本地回归已通过

12 月 30 日在 Linux 和 Node.js 26.15.1 上复验。Core 基于 `788fd4e` 构建，`dist/serve.js` 的 SHA-256 前 16 位为 `77d4b7ec4a92e603`。[ADR 0004](docs/adr/0004-recheck-delivery-and-isolate-client-views.md) 记录了验收条件和复跑命令。

<a id="x04"></a>

### X04 维护后只补发有效审批 · DONE

- [x] [模拟 Relay 暂停一分钟](tests/app/push/push.test.ts)，恢复后只受理一条有效审批，再过一分钟无重复请求。批准和拒绝两条均记录 `approval_resolved`，其余三条分别记录过期、撤销和退订。
- [x] 联调覆盖连续四轮暂停和重启。暂停期间模拟 APNs 调用和额度增量均为零。
- [x] 普通拒绝按原规则结束。先前结果未知时，后续暂停或拒绝仍保留不确定状态。

复验见[推送队列测试](tests/app/push/outbox.test.ts)和[投递规则](docs/DEPLOYMENT.md#31-push-notifications-registration-here-delivery-by-a-relay)。

<a id="a05"></a>

### A05 从设备记录定位推送失败 · DONE

- [x] 两台同名设备分别成功和失效。重新登录后仍可区分，连续失败归零后仍能找到最近一次永久失败。
- [x] 105 条混合记录先筛选再分页。页面区分记录缺失、暂存和待重试。重启后检查设备列表、两页历史及筛选结果的 HTTP 原文，均无设备令牌或令牌摘要。管理台与 HTTP 已支持单设备脱敏导出，CLI 无独立导出命令。

12 月 30 日新增[单设备历史导出](docs/adr/0005-device-history-export.md)。在「App 配对与推送」展开「投递历史」，选择「导出 JSON」。[接口测试](tests/delivery/http/routes/system/push-history-export.test.ts)核对了嵌套重试记录的脱敏结果。

新版 Core 基于 `788fd4e` 工作区构建，`dist/serve.js` 的 SHA-256 前 16 位为 `098c1f5fa26f096b`。连接模拟 Relay 并重启 Core 后，在 Chrome 英文桌面和中文 375 像素窗口从第二页导出全部 101 条记录，未混入同名设备的失败记录。模拟 503 后重试通过。

复验见[设备测试](tests/app/push/push.test.ts)和[历史筛选测试](tests/delivery/http/routes/settings/notifications.test.ts)。

<a id="a06"></a>

### A06 在管理台维护只读巡检 · DONE

- [x] [旧版 Lite Admin 读取器](scripts/smoke-legacy-schedules.mjs)连接本地开发版 Core。v0.1.2 与 v0.2.0 的请求和状态读取代码相同。空列表、普通计划与巡检共存、单项读取失败及分别改名时，旧版均能解析普通计划。重启后两类计划的名称和下次执行时间均正确。
- [x] 连接变化返回 409 时保留草稿。重新绑定并手动复查后可恢复隔离计划，全程不调用模型。
- [x] 页面区分部分队列与完整通过，证据隐藏原始任务 ID、凭据和上游错误正文。

复验见[管理台操作](docs/CORE-WEB-TUI.md)和[巡检接口](docs/CORE-PRODUCT-HTTP.md#deterministic-inspections)。

## Core · Phase 2 功能开发 · DONE

以下增量单独验收，不计入 12 月 29 日的 44 条标准。12 月 30 日在 Linux、Node.js 26.15.1、Chrome 英文桌面和中文 375 像素窗口上验收 `788fd4e` 工作区增量。开发构建 `dist/serve.js` 的 SHA-256 前 16 位为 `819b6e1293533c80`。

<a id="a15"></a>

### A15 核对通知实收 · DONE

- [x] [八种本地 HTTP 接收器](scripts/smoke-notifications.mjs)核对测试消息中的短码。管理台可按目标筛选、翻页、人工确认和脱敏导出。重启后再次确认沿用原时间，保留渠道受理结果。
- [x] [本地 Mailpit 和 ntfy](scripts/smoke-notification-inboxes.mjs)从收件箱和主题消息读取核对码后确认收件。SMTP 覆盖 STARTTLS 和隐式 TLS。
- [x] 明确拒绝后可重新试发。业务投递仅在本地退避时允许提前重试，同一重试请求只能生效一次。见 [ADR 0006](docs/adr/0006-channel-test-receipts.md)。
- [x] [跟踪下一次测试](docs/adr/0012-notification-receipts.md)可分开记录授权程序回执、登录后访问和人工确认。已验证本地 SMTP、ntfy、登录前后与链接预览。

<a id="a16"></a>

### A16 巡检发现故障时给出初步诊断 · DONE

- [x] 首条异常为不健康或未运行的容器时，新故障最多等待 3 秒获取只读诊断。超时仍建单，重复故障沿用工单。见[巡检测试](tests/app/recipes.test.ts)。
- [x] [扩展诊断](tests/app/inspection-coverage.test.ts)最多并发检查三个异常容器，合计限时 3 秒。存储空间不足、下载出错和无进展也会显示建议。首个容器超时不会将其他容器改作审批对象。
- [x] [多资源分析](docs/adr/0013-inspection-repair-scope.md)按独立指纹汇总共同异常。下载或磁盘错误可关联前后 15 分钟内的低空间工单，标明可能原因和证据数量。

<a id="a17"></a>

### A17 从故障历史复查恢复 · DONE

- [x] [模拟 Docker 联调](scripts/smoke-inspection-incidents.mjs)验证重启 Core 后沿用工单、审批前无写入、重复批准只执行一次重启。管理台复查通过后原工单显示恢复。见 [ADR 0007](docs/adr/0007-inspection-incident-evidence.md)。
- [x] 「故障历史」可申请重启审批。申请前和执行前重新核对目标和诊断，拒绝、重启结果和巡检恢复分别显示。Linux 本地 Core 和模拟 Docker 已验证并发申请、重启后读取审批和重复批准。Chrome 英文桌面和中文 375 像素窗口均跑通申请、刷新和复查。见 [ADR 0008](docs/adr/0008-inspection-restart-approval.md)。
- [x] [逐容器审批](tests/app/recipes.test.ts)支持已退出容器的启动与重启，操作成功后自动复查。双容器分别修复后才确认恢复。普通诊断与历史轮转保留活跃工单的审批决定。巡检不会自动申请或执行修复。

<a id="a18"></a>

### A18 发现和管理 MCP 能力 · DONE

- [x] [已配置服务发现与健康检查](docs/adr/0009-mcp-health.md)显示延迟、工具数量和故障指引。逐项停用在 Pi、产品调用与待审批调用中生效，重启后保留，恢复后仍按原规则审批。已验证本地 Streamable HTTP 与 stdio。

<a id="a19"></a>

### A19 运维日报、周报与趋势 · DONE

- [x] [运维报表](docs/adr/0010-operations-reports.md)按需读取保留的审计记录，展示 UTC 日报、周报、上期同期、七期趋势和脱敏下载。已验证轮转、重复记录、缺失提示和跨周边界。
- [x] 每个渠道可单独订阅已结束的日报和周报。已验证中英文订阅、退订、本地收件、重启去重和维护暂停。见[订阅测试](tests/agent/observability/report-delivery.test.ts)。

<a id="a20"></a>

### A20 模型费用与预算提醒 · DONE

- [x] [费用估算](docs/adr/0011-usage-costs.md)按服务商和模型拆分，区分未知单价与零费用，支持设置后续用量的备用单价、月预算提醒及跨进程去重。已验证本地用量记录、中文及英文页面和终端展示。
- [x] [预算提醒交接](tests/agent/observability/usage/costs.test.ts)与用量同时入库，交接中断一分钟后可恢复。双实例竞争只补交一次，关闭预算取消待交接提醒。月预算只提醒，后台每日 Token 限额仍独立生效。

## 真实环境验收

<a id="phase2-field"></a>

### Phase 2 待实测

- [ ] [A15](#a15) 在[授权渠道](#channels)核对收件端回执、消息实收和登录后的链接访问。
- [ ] [A17](#a17) 在真实设备审批启动或重启，核对操作结果和原工单的自动复查记录。
- [ ] [A20](#a20) 在授权模型账户对照相同计费周期的用量和供应商账单。

<a id="channels"></a>

### 追加需求 · 国内外通知实收

| 渠道                       | 已验证                                     | 待确认                     |
| -------------------------- | ------------------------------------------ | -------------------------- |
| 企业微信、钉钉、飞书、Bark | 本地接收器核对双语消息、业务回执和重启去重 | 授权群组或设备实收与点击   |
| Slack、Discord、Telegram   | 本地接收器核对试发、双语消息和去重         | 授权工作区或会话实收与点击 |
| SMTP                       | Mailpit 实收，覆盖 STARTTLS 和隐式 TLS     | 目标邮箱收件与链接         |
| ntfy                       | 本地服务器实收短消息和长消息               | 目标客户端展示与跳转       |

按[通知验证步骤](docs/DEPLOYMENT.md#33-multi-channel-notifications)向停用的测试目标试发一次。分别记录 UTC 时间、目标别名、服务商回执、收件和点击结果。结果未知时先查收件端。确认实收后再启用业务通知。记录中省略地址、密钥和消息正文。

<a id="x06"></a>

### X06 验证跨版本兼容与真机跳转

**APNs 实测通过。** 开发版 iPhone 已确认退出后收件，也验证过点击审批提醒。两次观察来自不同通知。

- [x] 稳定版与开发版交叉运行四种组合，再做准备、回退和再升级。20 项联调无跳过，含 9 次去重断言，覆盖维护与拒绝分类。自动报告列出各组合运行数、跳过数、去重次数和失败阶段，APNs 使用模拟服务。
- [ ] 在当前和最低支持的 iOS 上分别验证配对、断线重连、令牌轮换与退订。分别从锁屏点击审批和已订阅的工单通知，逐条核对收件与跳转是否对应同一 Core 和对象。撤销推送后仍可连接，再单独撤销访问授权。

<a id="a13"></a>

### A13 验证 Sonarr 只读查询

- [ ] 按用户需求频次复核服务选择。在授权实例验证在线、离线、凭据失效、升级、超时、重连和移除配置。移除配置后原有服务应正常工作。当前已用真实 MCP 进程和模拟后端跑通这些场景。
- [x] 队列快照缺少稳定事件标识，试点只读。[接入说明](docs/PROVIDER-MCP.md#read-the-sonarr-queue-through-mcp)列出权限范围和复验步骤。接入事件前需证明重放不重复、状态变化可追踪。

## 需要数据或预算

<a id="r01"></a>

### R01 为审批保留投递额度

- [x] 分别耗尽设备、Core 和服务的普通额度，审批仍能使用预留量。总额用完后所有类别均受限。
- [x] 并发争用最后一个名额时无超额，上层拒绝不扣下层计数。覆盖重启、UTC 换日与重复事件。
- [ ] 用脱敏运行样本比较审批拒绝率、普通通知限流率和受理延迟。模拟回放显示预留会挤占普通通知，暂不调整默认值。

<a id="a11"></a>

### A11 比较直接读取与聚合读取

- [ ] [离线对照](docs/ORCHESTRATION-BENCHMARK.md#compare-cold-and-reusable-pages)共 560 个样本，已记录分组样本量、中位数、P95 和异常识别结果。预算确认后在真实模型和 NAS 上复测缓存、时延和平均单次成本，注明波动。
- [x] 保留默认路径与回退开关。只有漏报不增加、覆盖不下降且费用或时延改善可复现时才考虑切换。

## 发布前复核

<a id="a09"></a>

### A09 对齐版本和回退基线

- [ ] 已验证干净安装与无标签开发镜像。正式发布获准后，从同一提交全新安装并构建，核对签署、包版本、镜像标签、启动与重启后的健康响应及容器内提交标识。
- [x] [完整检查](docs/DEPLOYMENT.md#10-release-smoke-test-and-the-release-gate)通过 2,463 项，默认跳过的 5 项联网检查另跑通过。新增提交的 DCO 和格式检查通过，历史缺签记录另存。
- [x] 临时卷演练升级、重启、回退、再升级和备份恢复。签名密钥、设备登记、待同步撤销、待发审批和巡检配置均已核对。

## 已核实的任务

<details>
<summary>提醒与设备诊断 · X05、A03、A04、R02</summary>

<a id="x05"></a>

### X05 区分未知、暂时拒绝与永久拒绝 · DONE

- [x] 模拟超时后成功、受理后丢响应、明确拒绝、临时拒绝及令牌失效，核对历史、重试和发送次数。
- [x] 受理记录已保存时，两端重启后重试只触发一次模拟投递。上游结果未知时仍可能重复送达。
- [x] 单设备永久失败不阻塞其他设备。耗尽重试后仍能查到最后一次明确失败原因。

<a id="a03"></a>

### A03 队列写盘失败可见、可恢复 · DONE

- [x] [故障注入](tests/app/push/storage.test.ts)覆盖只读、磁盘满、重命名失败和损坏文件。保留完整快照，健康响应隐藏路径、令牌和正文。
- [x] 写入恢复后自动补存，重启仍保留 ID、顺序和重试时间，已确认受理的事件不重发。
- [x] 已标明持久化边界。仅在内存中的消息可能因强制退出丢失，若需保证持久化，再决定写盘失败时是否拒收。

<a id="a04"></a>

### A04 免打扰期间的暂存与过期 · DONE

- [x] 11 个不同事件暂存 10 个、溢出 1 个，重复最后一个 ID 不增加计数，重启后结果一致。
- [x] [静默窗口测试](tests/app/push/quiet-notifier.test.ts)覆盖跨午夜、换时区、缩短与取消。解除后只释放有效事件，分发前按事件计数。
- [x] 超过有效期时可查过期数量与原因，静默中的手动测试显示暂存。

<a id="r02"></a>

### R02 区分存活、能力与就绪状态 · DONE

- [x] 暂停配对不影响已登记设备投递，暂停发送不阻止撤销，存活检查均正常。
- [x] 模拟缺少配置、存储只读和上游异常。运维人员能定位故障，公共接口隐藏配置细节。
- [x] 各原因有排查和恢复步骤，缺少近期投递样本时显示证据不足。

</details>

<details>
<summary>巡检、下载、待办与部署 · A07、A08、A10、A12、A14</summary>

<a id="a07"></a>

### A07 完整恢复后再告警 · DONE

- [x] [模拟时钟回归](tests/app/recipes.test.ts)核对触发 ID、工单、审计和通知次数。离线、未授权、部分覆盖和重启不解除异常。完整恢复写回原工单，再次异常开新单。连续两次格式漂移触发隔离。
- [x] 隔离 Docker 和 aria2 实例记录 8 次审计、3 张工单及对应本地回执。后台预算为零时仍可只读巡检。

<a id="a08"></a>

### A08 同名下载任务与会话隔离 · DONE

- [x] [隔离 qBittorrent 实测](docs/DOWNLOAD-REFERENCES.md)区分同名对象，模型可见名称、路径、分类、提示、事件和历史隐藏原始标识。
- [x] 换会话、超过五分钟、连接修订改变或目标消失后，旧引用不能写入。离线与过期分别提示。
- [x] 未批准、拒绝及审批期间目标变化均无写入。一次批准只派发一次，结果可追溯。

<a id="a10"></a>

### A10 统一待办入口 · DONE

- [x] [只读汇总](web/tests/pending.test.ts)关联工单和授权，用来源与 ID 区分同名资源。详情重读，其他客户端已处理的事项刷新后消失，历史保留。
- [x] 单个来源离线不影响其余列表，权限不足不显示数量或摘要。审批仍由原流程处理。

<a id="a12"></a>

### A12 本地存储容量巡检 · DONE

- [x] [多卷回归](tests/agent/orchestration/schedules/capacity.test.ts)覆盖越界、连续低值、临界波动、恢复与再次越界。每轮异常只建一张工单。
- [x] 无效总量、缺失数据和挂载变化不判健康。零可用空间可告警，重复挂载合并计算。巡检不调用模型或删除文件。
- [x] 回退前暂停容量计划并备份数据。旧版跳过独立的容量计划文件，重新升级保留配置与暂停状态。

<a id="a14"></a>

### A14 容器出站限制与恢复 · DONE

- [x] [Linux Docker 演练](docs/CONTAINER-EGRESS.md)覆盖默认与受限网络。允许的模拟模型请求、通知和局域网只读检查正常，受限目标被阻止，能区分认证与网络错误。
- [x] 撤销限制后恢复连通性，日志省略凭据。其他操作系统、运行时和网络模式仍需单独验证。

</details>

## 持续回归的既有行为

以下 5 项是原计划的 P0 基线，单独复验，不计入上面的 44 条。

| 编号 | 回归时核对                                                                                                                                                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01  | 同一实例对同一容器、动作和幂等键发起 16 个并发请求并重放，模拟重启仅一次，拒绝时为零。[写入前持久化](tests/agent/capabilities/action/service.test.ts)阻止进程中断后自动重放，结果未知时需核实。 |
| A02  | 工具事件、审批摘要和历史隐藏一次性登录码，授权登录仍可使用原值，业务状态码保留。                                                                                                                |
| X01  | 设备试发按事件 ID 追踪，分开记录排队、APNs 受理和设备实收。                                                                                                                                     |
| X02  | 工单按设备订阅，重复异常复用工单。退订后继续建单并停止向该设备推送。                                                                                                                            |
| X03  | 撤销推送后立即在本地停发，远端未确认时保留待同步状态，升级重启后可恢复。访问授权独立管理。                                                                                                      |

## 后续范围

保留[已弃用的 Node Relay](relay/README.md)供现有部署迁移。替代服务完成正式验收、迁移与重新配对验证后再考虑移除，保留 Core 的配对和发送能力。其他服务优先通过 [MCP](docs/PROVIDER-MCP.md) 只读接入。

[产品接口](docs/CORE-PRODUCT-HTTP.md)与[架构约定](CONTEXT.md)记录支持范围。旧 Goal API、第二套运行时、Web 媒体播放器和任意文件访问不列入本轮。
