# Thebe Agent — Roadmap

> 这里记录下一步验证、候选方向和范围限制。已发布的改动见 [更新日志](CHANGELOG.md)。

See the [changelog](CHANGELOG.md) for shipped changes and the [HTTP API](docs/CORE-PRODUCT-HTTP.md) for supported operations.

Use Core from the terminal, the HTTP API, MCP or [Lite Admin](docs/CORE-WEB-TUI.md).
At `/web/`, you can continue the App's main conversation, configure models and
manage server status, schedules, skills, MCP connections, push pairing and OAuth clients.

## Scope

Core is a homelab tool server with approvals and an audit log, plus an agent for the terminal.
It is not a general agent platform or a chat gateway. That shapes the plan:

- Reach other agents through `/mcp` rather than replacing them. Write tools, host gating,
  irreversible checks, audit, and target-scoped tokens are shipped. Hosts can also
  enable the [Core approval queue](docs/CORE-PRODUCT-HTTP.md#mcp-write-approvals).
- The selected runtime supplies the agent loop for interactive and background work.
- Keep `/v1` and `/mcp` stable; clients built on them should not need Core-specific changes.

## Pi 运行时评审 · 四项修复 DONE

12 月 30 日完成 [Pi 1.12 评审和实施验收](docs/PI-RUNTIME-REVIEW.md)。以下项目单独跟踪，不计入原计划完成数。

- [x] 独立分支已隔离。[历史节点回归](tests/adapters/pi/session/pi-session.test.ts)覆盖内存和磁盘。父子继续写入后分别回读全部条目和当前分支，无串写。
- [x] A20 按新增条目和模型记账。[费用回归](tests/adapters/pi/session/usage.test.ts)覆盖重复提交、恢复、分支继承、子会话重复记账和混合定价。
- [x] [压缩状态](tests/adapters/pi/session/compaction.test.ts)按当前分支恢复时间并读取模型设置。冷恢复、切换分支、旧时间戳和关闭压缩均已复验。
- [x] A18 检索与首轮提示复用 Pi 的参数声明检查。[模拟模型请求](tests/adapters/pi/session/pi-session.test.ts)与[检索测试](tests/adapters/pi/session/tool-search.test.ts)验证了过滤、权限和相关性。

- [x] SDK 加载器删除两个无调用的绑定，其余 17 项中 14 项改用公开接口，包管理也使用公开入口。Node.js 24.24.0 和 26.15.1 均用构建产物完成模拟对话和分支回读。[最终退出](tests/adapters/pi/lifecycle.test.ts)释放自建模型运行时，暂停期间保留。

- [x] [Goal 和 Ticket 评审](src/agent/orchestration/executors/runner.ts)在声称通过却缺少证据时最多补答一次。已验证补答禁用工具，预算不足不补答，证据仍为空不通过。
- [x] Code Mode 的调用、审批和拒绝事件保留父调用 ID。终端 `/usage` 显示[当前会话响应统计](docs/CORE-WEB-TUI.md)。真实终端与模拟模型已复验。

- [x] [事件评估旁路对照](docs/CORE-PRODUCT-HTTP.md#optional-classifier-comparisons)默认关闭。Web 支持通用对话模型和原生决策模型，按模式分别统计逐规则差异。Linux 上使用 Node.js 24.24.0 和 26.15.1 从构建产物调用 Pi 1.12 的 Jev 接口，用模拟 HTTP 响应验证了规则差异、用量、重启回读与去重。工单和权限继续使用原评估结果。
- [ ] 使用经授权的脱敏样本和真实决策模型，人工复核逐规则漏报、误报，测量耗时与费用。当前没有启用自动初筛。

**隔离实验已完成。** Durable 测过强杀和重复信号。第二个写入进程仍能打开同一个库，暂缓接入。Roam 只验证了待办投影。两者均未接管产品流程。

## Development checks

The working tree still reports 0.2.0. Use the commit and build digest to
distinguish it from the published image. See [Deployment](docs/DEPLOYMENT.md)
for the release checks.

- [Lite Admin](docs/CORE-WEB-TUI.md) shows per-device push attempts, quiet
  hours and retry status. Its read-only attention list refreshes each source
  independently. Check notifications using local receivers before testing
  delivery to an authorized account.
- The maintainer confirmed APNs delivery in a manual test. The automated
  compatibility checks use simulated APNs.
- [Deterministic inspections](docs/CORE-PRODUCT-HTTP.md#deterministic-inspections)
  keep incidents open across incomplete reads. The storage check tracks
  consecutive low readings and recovery per device. Pause storage checks
  before reverting to the published image.
- [Isolated qBittorrent checks](docs/DOWNLOAD-REFERENCES.md) cover duplicate
  names, 40-character hashes, approval and stale references.
- The [paired benchmark](docs/ORCHESTRATION-BENCHMARK.md) exercises both read
  paths with cold and reusable caches. Offline results support keeping the
  current defaults. Provider costs and host-specific latency remain open.
- The [Sonarr MCP pilot](docs/PROVIDER-MCP.md) uses a local service fixture.
  [Container egress checks](docs/CONTAINER-EGRESS.md) exercise an opt-in
  Docker network policy and its rollback.

## Next

- [ ] Verify pairing, reconnects and object handoff on current and oldest
      supported iOS. Open an approval and a Ticket from the lock screen and
      check the selected Core and object. Test push and access revocation separately.
- [ ] Confirm receipt and link handling for each enabled third-party channel
      in an authorized inbox, group or client.
- [ ] Repeat the paired benchmark with a budgeted model and representative NAS.
      Require lower cost or latency without more missed anomalies before changing defaults.
- [ ] Validate read-only Sonarr access against an authorized installation before
      expanding provider coverage.

## Later

- **More service coverage through provider MCP.** Radarr, Sonarr, Lidarr,
  Prowlarr, Jellyseerr, Plex, Proxmox, and TrueNAS are reached through each
  service's own MCP server (`.thebe/mcp.json`, with `headers` for token auth),
  not as new built-in `vendor.tool` modules; Core adds a built-in adapter only
  where it owns the semantics (the approval → execute → verify → receipt action
  path, as with containers and diagnosis).
- **Container network policy.** Verify additional runtimes and host network
  modes separately. See the [sandbox boundaries](docs/SANDBOX.md).

## Candidate directions (identified, not scheduled)

- **New provider-native background-task producers.** OpenList, Arcane, and
  qBittorrent are already on the Activity source seam; another provider extends
  the same feed rather than adding a new lifecycle owner.

## Not planned

Explicit non-ships from `CONTEXT.md` and `docs/CORE-PRODUCT-HTTP.md`, kept here so
they are not re-raised as omissions:

- A public Goal API (retired in favor of Tickets), a Goal identity rewrite, or
  `GET /v1/goals/{id}/runs`.
- A Web media player or library browser that duplicates the App's media workflows.
- Replacing raw `/mcp` for integrations.
- Skill file or arbitrary extension code editing.
- Arbitrary filesystem browsing, uploads, or unrestricted Artifact paths.
- A chat-tool `/v1/approvals` collection (diagnose-restart uses `/v1/activity`;
  tool confirmations use `/v1/permissions`).
- A default Core-side approval queue for `/mcp` writes. By default the calling agent and its
  client ask their user, while Core enforces token scopes, the host write switch, irreversible
  checks and audit. A host can opt in to a Core queue with `THEBE_MCP_WRITES=approval`.
- A second agent loop, or a Thebe-owned transcript store.
- Native App screens and provider clients inside Core.
- Self-hosted inference; external agent gateways or Python sidecars as dependencies.
