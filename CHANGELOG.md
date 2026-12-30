# Changelog

Thebe Agent release notes cover changes that affect operators, clients and integrations.
This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Dates use YYYY-MM-DD.

## [Unreleased]

## [0.2.1] - 2026-12-30

### Added

- Review notification delivery and receipts, export per-device and channel history, and recover queued alerts.
- Inspect storage and service incidents, request approval for a scoped repair, and recheck recovery on the original ticket.
- Check MCP connection health and disable individual tools in active sessions.
- View operations reports, per-model usage and monthly budget alerts in Lite Admin.
- Compare event rules with a native decision model or a chat model. Comparisons are off by default and cannot authorize work.

### Changed

- Update Pi to 1.12 and require Node.js `^24.24.0` or `>=26.15.0`.
- Show provider response and rate limit statistics in `/usage`. Attribute usage to each model without charging inherited history twice.

### Fixed

- Isolate forked sessions, restore compaction state on the active branch and filter incompatible tool declarations.
- Coalesce overlapping container restart retries and redact one-time codes in tool summaries.
- Preserve readable package metadata and dependency overrides in standalone installations.

## [0.2.0] - 2026-12-23

### Breaking changes

- Pi is now the only built-in runtime. The experimental DeepSeek Harness (DSH), its private MCP bridge, `dsh-ptc` and `dsh-office-kit` have been removed. External ACP and MCP remain available.
- Remove calls to `PATCH /v1/runtime` and `POST /v1/plugins/dsh/toggle`. Use `GET /v1/runtime` for diagnostics. Clients must tolerate the removal of DSH capabilities, SDK version and plugin bundle fields. Sandbox mode is now `off` or `os`.
- Core rejects unsupported runtime selections before generating credentials. Non-null `workspacePath` and `outputDirectory` values must be strings.

### Changed

- Apply settings only after saving successfully. Keep session permission overrides separate from persisted defaults.
- Use the same trigger checks for live and replayed events. Drain startup replay in order during shutdown.
- Share pending qBittorrent logins within each provider. Keep navigation and attachment checks consistent in Web Admin.

### Fixed

- Reuse the recorded Eval session after an interrupted start and check for an existing goal before starting work again.
- Report malformed aria2 version and CloudSaver login responses as probe errors.
- Ignore invalid optional settings individually while retaining valid provider and plugin preferences.

### Upgrade from 0.1.2

**Export any DSH conversations you need before upgrading.** Back up the data volume and configuration. Remove `THEBE_RUNTIME=dsh` and `"runtime": "dsh"` from the environment and `config.json`, or set both to `pi`. Configure a compatible provider under Models to continue using DeepSeek.

Pi hides DSH history. The first new message in a former DSH main chat starts a fresh Pi session under the same chat ID. Original transcripts remain on disk. Verify authenticated `GET /v1/health` reports `0.2.0` and `GET /v1/runtime` reports `active: "pi"`. Keep the old image and matching backup for rollback.

## [0.1.2] - 2026-12-20

### Fixed

- Use the HTTPS API address for phone invitations when the Web console runs on a separate port. Pending or revoked push registrations no longer count as paired devices.
- Accept passwords of at least eight characters during first sign-in and account resets. Existing accounts continue to work.
- Keep runtime files readable in container images built with restrictive file permissions.
- Reuse matching inspection results within a turn, distinguish unavailable sources from healthy services, and report observed download counts separately from limits.

### Added

- Chat with the main Agent at `/web/`. Follow streaming replies and tool activity, stop generation, search history, copy formatted replies and code, or attach a text log up to 12 KiB.
- Configure providers, select a shared model, or preview a single prompt without tools or conversation history. Preview requests count toward model usage.
- View token totals, cache hit rates and cost estimates in the console or with `/usage`.
- Connect local ACP clients through `thebe-acp`, resume named conversations and delegate homelab checks with the Thebe skill.
- Search for skills and Pi plugins, inspect ACP sessions, and manage phone access separately from push delivery.

### Changed

- Web account sessions survive refreshes and Core restarts for the remainder of their eight-hour lifetime. Signing out, resetting the account or rotating the owner key invalidates access.
- Use `THEBE_WEB_PORT` with `THEBE_WEB_ORIGIN` to serve the console separately from the API.

### Upgrade

Back up your data directory, upgrade to `v0.1.2` and check that authenticated `GET /v1/health` reports `0.1.2`. For a new installation, sign in at `/web/` as `admin` with the password from `THEBE_WEB_INITIAL_PASSWORD_FILE` in the startup log, then choose a different password. See the [Web sign-in guide](docs/CORE-WEB-TUI.md) for recovery.

## [0.1.1] - 2026-12-18

The main session can now follow a service incident from the first alert through
investigation and an approved fix. For routine checks, scheduled inspections can
report container and download problems without calling a model.

### Breaking changes

**Upgrading from 0.1.0 requires client changes.** Check any scripts, saved
permissions and integrations that call tools or manage long-running tasks.

| Area               | What to update                                                                                                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js            | Use Node.js 24.22.3 or later in the 24.x line, or 26.13.1 and above. Node.js 25 is unsupported.                                                                                                                                               |
| Tool names         | Replace dotted IDs in scripts, prompts and permission lists. For example, use `container_list` for `container.list` and `download_delete` for `download.delete`. Refresh cached tool lists. Saved permissions under old IDs may prompt again. |
| OpenAPI tools      | Replace `service_api_*` with `service_discover`, `service_read`, `service_write` and `service_confirm` as appropriate. Discover generated reads as `service__<service>__<operation>`.                                                         |
| Long-running tasks | The public `/v1/goals` and session goal routes now return `404`. Create and list work at `/v1/tickets`. Use `/v1/tickets/{id}/execution` and `/v1/tickets/{id}/log` to follow progress.                                                       |
| MCP tokens         | Scoped `mcp:write` tokens cannot perform irreversible operations such as deleting downloaded files. Grant `mcp:irreversible` only to clients that need it.                                                                                    |

### Added

- **Main session and Tickets.** Delegate work, reply to a blocked task, pause or retry it, and attach related events to an open Ticket. The main session can recall prior decisions and artifacts across restarts.
- **Container and download inspections.** Bind a specific service instance, see unhealthy items first and check which sources were unavailable. Compatible clients can render full lists from separate snapshots while the model receives a summary.
- **Download plans.** Preview dependent pause, resume and queue removal steps together. Core verifies each step after approval and records skipped or uncertain outcomes.
- **App handoff.** Ask about a selected download or share a reviewed diagnostic result with the main session. Linked downloads use short-lived references scoped to the conversation.
- **Scheduled inspections.** Run read-only container and download checks without a model. Repeated reports of the same incident share a Ticket. Repeated contract failures put the affected recipe in quarantine.
- **Lite Admin.** Manage integrations, schedules, skills, OAuth connections and maintenance from the bilingual interface at `/web/`. Set `THEBE_WEB_PORT` to serve it on a separate port.
- **External agents.** Connect over stdio with `thebe-mcp` or use OAuth on the HTTP endpoint. Operators can restrict tokens to specific tools and expose a dedicated MCP listener.
- **Notifications.** Configure quiet hours and retry delivery across restarts. Route owner alerts to messaging services and follow pending approvals through `/v1/approval-events`.
- **Storage.** Browse local roots and WebDAV alongside OpenList. File tools support uploads, renames and removals.

### Changed

- Pi remains the default runtime. Select experimental DeepSeek Harness explicitly with `THEBE_RUNTIME=dsh`. An environment override takes precedence over a saved runtime choice.
- The Activity feed distinguishes work that needs attention from running, paused and completed work. Use `GET /v1/activity?stage=person` to list items needing a response.
- Background assessments and autonomous work can share a daily token budget.

### Fixed

- Preserve valid JSON when redacting structured tool results, including boolean fields such as `bypass`.
- Report unavailable monitoring separately from healthy results when a container provider is missing.
- Check for name collisions before copying or moving files through OpenList.
- Cancel local terminal commands on Linux and macOS even when a child process holds the output stream open.

### Security

- Set `THEBE_MCP_WRITES=approval` to hold eligible external writes for an operator. Core rechecks grants before dispatch. The default still allows writes subject to client permissions. Set `off` for read-only access.
- Provider MCP tools require operator-defined read permissions. A provider's own read-only hint is insufficient.
- Audit entries identify the calling token and include redacted summaries for writes. Unattended work no longer inherits interactive permission bypasses.
- Update dependencies including Vite, cross-spawn, minimatch, semver and tar.

### Upgrade

1. [Back up persistent data](docs/DEPLOYMENT.md) and retain your previous build for rollback.
2. Review the compatibility table above and the [configuration guide](docs/configuration.en.md). For container deployments, build from the `v0.1.1` source tag.
3. After restarting, check that authenticated `GET /v1/health` reports `0.1.1`. Refresh tool discovery and verify a read against a configured service before resuming automation.

[Release notes](https://github.com/unitsung/thebe-agent/releases/tag/v0.1.1) · [Full comparison](https://github.com/unitsung/thebe-agent/compare/v0.1.0...v0.1.1)

## [0.1.0] - 2026-10-22

First public release of Thebe Core.

### Added

- Run an embedded Pi agent from the terminal, the HTTP API or an MCP client.
- Manage container, media, music, file and download services. Connect additional services through OpenAPI, external MCP servers and skills.
- Track long-running Goals, subagents and schedules in the Activity feed.
- Review sensitive actions through approvals, shell isolation, per-device tokens and an audit log.
- Deploy a single container with persistent state in `/data`.

[Original release notes](https://github.com/unitsung/thebe-agent/releases/tag/v0.1.0) · [Detailed 0.1.0 changelog](https://github.com/unitsung/thebe-agent/blob/v0.1.0/CHANGELOG.md)

[Unreleased]: https://github.com/unitsung/thebe-agent/compare/v0.2.1...dev
[0.2.1]: https://github.com/unitsung/thebe-agent/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/unitsung/thebe-agent/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/unitsung/thebe-agent/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/unitsung/thebe-agent/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/unitsung/thebe-agent/releases/tag/v0.1.0
