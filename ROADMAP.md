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

## Next

See [Deployment](docs/DEPLOYMENT.md) for release checks. These live checks remain
open for [read-only inspections](docs/CORE-PRODUCT-HTTP.md#read-only-inspections).

- Verify that an isolated qBittorrent instance handles 40-character hashes and
  duplicate names without exposing raw IDs. Reject stale references after a
  connection change or a switch to another session.
- Test App pairing, object handoff, reconnects, push delivery and approval links.
  Record simulator and device results separately for current and supported older iOS versions.
- Compare direct and aggregated reads with the [orchestration benchmark](docs/ORCHESTRATION-BENCHMARK.md).
  Alternate at least ten runs per cache condition with identical data, tasks and models.
  Require lower cost or latency without more missed anomalies before changing the default.
- Verify that `inspection.v1` deduplicates alerts, isolates incompatible responses,
  detects recovery and delivers notifications before expanding App controls.

## Later

- **More service coverage through provider MCP.** Radarr, Sonarr, Lidarr,
  Prowlarr, Jellyseerr, Plex, Proxmox, and TrueNAS are reached through each
  service's own MCP server (`.thebe/mcp.json`, with `headers` for token auth),
  not as new built-in `vendor.tool` modules; Core adds a built-in adapter only
  where it owns the semantics (the approval → execute → verify → receipt action
  path, as with containers and diagnosis).
- **Container network policy.** The Pi host sandbox supports network rules.
  The release container has no egress policy. Decide which deployments need
  outbound restrictions and where operators should enforce them.
  The current matrix and verified boundaries are in [docs/SANDBOX.md](docs/SANDBOX.md).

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
