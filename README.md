# Thebe Agent

[简体中文](README.zh-CN.md) · [Website](https://www.thebe.cc) · [Product Overview](https://core.thebe.cc/en/) · [Documentation](https://docs.thebe.cc/en/)

**Thebe Agent** is an open-source, self-hosted homelab AI agent server with approval gates, an append-only audit log, an MCP server, a terminal TUI, and an HTTP API. It connects to the services you already run (NAS, Docker/Arcane, media library, photos, music, files, downloads, notifications) and lets an agent operate them safely: reads run freely, risky actions wait for your approval, and every call is recorded.

For a multi-page inspection, Pi can use [programmatic tool calling (PTC)](docs/ORCHESTRATION-BENCHMARK.md) to collect results in Code Mode and give the model a short list of anomalies and unchecked sources. Try asking “Which containers or downloads need attention? Include any sources you could not check.” The model chooses the tools, so check the session trace to see which path it used.

In Agent Code Mode, `media_check` can check Emby or Jellyfin holdings and use Prowlarr for explicit searches of authorized sources. These checks work without Mediary. [Mediary Scout](docs/MEDIARY.md) and [Cue](docs/CUE.md) are optional MCP connections. Transfers require separate approval.

Run it on a NAS, a mini PC, a Raspberry Pi, or a cloud server. Use it five ways:

- **In your browser.** Open `/web/` to chat with the same Agent as the App, configure providers, test a model and check usage. See the [Web sign-in guide](docs/CORE-WEB-TUI.md).
- **As an MCP server** for the agent you already use. Clients can call the HTTP `/mcp` endpoint with a scoped token or spawn the dedicated `thebe-mcp` stdio binary.
- **As an ACP agent.** A harness with ACP client support can launch `thebe-acp` and delegate a multi-turn conversation to Thebe.
- **As a terminal agent.** The TUI and CLI use embedded [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) to read files, edit files and run commands in your workspace.
- **Through its HTTP API.** Sessions, Tickets (durable execution & background work), schedules, an activity feed, SSE approval events (`/v1/approval-events`), approvals, and the audit log, documented in OpenAPI at `/docs`.

The name comes from Thebe, a moon of Jupiter (Jupiter XIV), pronounced /ˈθiːbi/.

> **[v0.2.1](https://github.com/unitsung/thebe-agent/releases/tag/v0.2.1)** · Export DSH conversations before upgrading. Review the [migration steps](CHANGELOG.md#upgrade-from-012) and [security guidance](SECURITY.md).

## What it can do

With a model and a workspace configured, the agent can read files, edit files, and run commands across multiple steps in one task. Edits and commands ask for confirmation by default. Longer work runs as a Ticket, a background worker, or a schedule.

With services configured, it can also:

- **Media library**: Search Emby and Jellyfin by title, person, or year, read overviews and cast, and trigger library scans
- **Photos**: Search Immich photos by visual content
- **Music**: Browse Navidrome albums, artists, playlists, and lyrics, and manage the play queue; optional NetEase and SQMusic lookups plus approval-gated SQMusic downloads
- **Files, storage & downloads**: Browse and organize files across OpenList, WebDAV, and local roots, run STRM repair and cloud transfers, start offline downloads, and list or control downloads in qBittorrent and aria2; chain Prowlarr search, download, copy, library scan, and verification
- **Containers**: Read container status and logs through Arcane or the Docker Engine API behind a restricted `docker-socket-proxy`; start and restart ask for confirmation
- **Generic OpenAPI services**: Call any HTTP service from an OpenAPI 3 or Swagger 2 document you provide; allow-listed reads open automatically while writes ask for confirmation
- **Notifications & IM**: Deliver alerts through 25+ built-in owner notification channels (`webhook`, `ntfy`, `Bark`, `Telegram`, `QQ`, `iMessage`, `Slack`, `Discord`, `SMTP`, `Apprise`, etc.) with quiet hours and retryable outbox delivery, plus two-way IM chat (Telegram, QQ, local `imsg`)
- **Skills, MCP & web search**: Load skills, connect external MCP servers from `.thebe/mcp.json`, and search the web through your own SearXNG instance (off until `THEBE_WEB_SEARCH_URL` is set)

In a dev source build, open **Notifications → Add target**. Save, send one test and check the receiving app or inbox before enabling automatic delivery. See [channel setup and troubleshooting](docs/configuration.en.md#multi-channel-notifications).

Models, service URLs, and credentials are documented in the [configuration guide](docs/configuration.en.md).

## Quick start

Use `ghcr.io/unitsung/thebe-agent:0.2.1` or build the container from source. Before starting, prepare writable data and workspace directories as described in the [deployment guide](docs/DEPLOYMENT.md). Run these commands in a fresh checkout to build locally.

```bash
cd deploy
umask 077
cp .env.example .env
mkdir -p data workspace
# Verify the container user node can write to both mounts before starting.
docker compose up -d --build
docker compose ps
```

From source, without Docker (Node.js `^24.24.0` or `>=26.15.0`; npm is bundled, and a workspace directory is required):

```bash
npm ci
cp .env.example .env.local
THEBE_WORKSPACE_DIR=/srv/thebe-workspace npm start
```

Thebe Agent does not ship a model. Configure a provider and select a model in the Web console under **Providers & models** or in the terminal with `/settings`. `GET /v1/provider` only lists providers and authentication methods. Connect services with the [configuration guide](docs/configuration.en.md).

## Using Thebe Agent

**Start a conversation over ACP.** Configure a model and workspace in Thebe, then run `npm run build` once. Add a stdio agent to a local [Agent Client Protocol](https://agentclientprotocol.com/protocol/v1/session-setup) client. Launch `thebe-acp` if installed, or use these process settings.

```json
{
  "command": "node",
  "args": ["/absolute/path/to/thebe-agent/dist/acp-stdio.js"],
  "env": { "THEBE_WORKSPACE_DIR": "/absolute/path/to/project" }
}
```

Send `initialize`, then `session/new` with an absolute `cwd` matching Thebe's workspace (`workspacePath` in `config.json` takes precedence) and an empty `mcpServers` array. Thebe configures tools locally and rejects additional directories and client-supplied MCP servers. Reuse the returned `sessionId` for `session/prompt` with text and resource links. Links are passed as text references. Receive replies and tool progress through `session/update` and interrupt a turn with `session/cancel`.

After a restart, send `initialize` again, then use the same `sessionId`, `cwd` and empty `mcpServers` with either method. Both restore the conversation without executing past tools or requesting approval again.

- `session/resume` restores context silently for clients that already have the conversation.
- `session/load` also replays messages and redacted tool results in order through `session/update` before returning success.

Keep the same workspace, runtime and storage directories, including both Core metadata and runtime history. Sessions created outside ACP, older sessions without an ACP workspace binding and nonempty sessions whose transcripts are missing cannot be restored through ACP.

Harnesses with shell access can use acpx from the configured workspace. Reuse the session name for follow-up prompts.

```sh
acpx --agent thebe-acp sessions ensure --name homelab
acpx --agent thebe-acp prompt -s homelab "List the files in this workspace"
```

For automatic delegation from Codex, Claude Code or DeepSeek Harness (DSH), [install the Thebe skill](docs/configuration.en.md#thebe-skill-for-external-agents). The host chooses when to run `thebe-call`, which uses acpx to start Thebe and continue a named ACP session. Tools that require a paired Thebe App are unavailable over stdio ACP.

Use this entry point with trusted local clients only. It uses Thebe's runtime and session permission policy. Clients can allow once or deny via `session/request_permission`. Cancellation, invalid choices and expired approvals grant no access. Scoped MCP tokens and `THEBE_MCP_WRITES` apply only to MCP.

**With your own agent (MCP).** `POST /mcp` is a stateless JSON-RPC endpoint (tools only) that exposes Thebe Agent's capabilities. Send the token in an `X-Thebe-Token` header:

```bash
curl -s -X POST -H "X-Thebe-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' http://127.0.0.1:8787/mcp
```

For HTTP, configure your MCP host with that URL and header.

For stdio, build the server from the root of this checkout. The public npm package `thebe-core` belongs to another project.

```bash
npm ci
npm run build
```

In your MCP host, set `args` to the absolute path of the built script and `THEBE_WORKSPACE_DIR` to the workspace you want the agent to access. If your [configuration file](docs/configuration.en.md) sets `workspacePath`, it takes precedence over `THEBE_WORKSPACE_DIR`.

```json
{
  "command": "node",
  "args": ["/absolute/path/to/thebe-agent/dist/mcp-stdio.js"],
  "env": { "THEBE_WORKSPACE_DIR": "/absolute/path/to/workspace" }
}
```

The host runs `node /absolute/path/to/thebe-agent/dist/mcp-stdio.js` directly. You can leave Core's public HTTP server stopped.

The stdio server reads newline-delimited JSON-RPC on stdin, writes protocol messages to stdout and logs to stderr. It shares tool visibility, write permissions, irreversible action checks, auditing and shutdown behavior with `/mcp`.

An agent connected either way can use write tools (restart a container, edit a playlist, or a provider's write tools). Thebe Agent does not prompt interactively on the MCP path: each tool carries `readOnlyHint` and `destructiveHint`, and asking the user is up to the calling agent and its client. Every write is recorded in the audit log. Set `THEBE_MCP_WRITES=off` to make `/mcp` read-only, or `THEBE_MCP_WRITES=approval` to hold writes until a person decides them through `GET /v1/mcp-approvals` and `POST /v1/mcp-approvals/{id}/resolve`. Only a full-access token can decide; an `/mcp`-scoped token cannot approve its own request. To grant least-privilege access, issue a scoped token with `thebe token create <name> --scope mcp:read` (or `mcp:write`, or `mcp:irreversible` for destructive actions): that token works only on `/mcp`, and can be sent as `Authorization: Bearer <token>`. Repeat `--scope` to combine grants:

```bash
thebe token create "Media reader" --scope mcp:read \
  --scope mcp:tool:container_restart:write \
  --scope mcp:service:navidrome:write
```

`tools/list` and each invocation apply the same tool/service target and `read`/`write`/`irreversible` level check.

**In the terminal.** `npm run tui` builds and starts the interactive UI. After a build, `node dist/cli.js` (or `thebe`, the package's `bin`) does the same, and `thebe -p "list my containers"` runs one prompt and exits. `thebe --help` lists the session and MCP subcommands, and `thebe doctor` reports the isolation posture.

**Over HTTP.** Protected routes require valid credentials. `POST /v1/access/login` checks the username and password. `POST /v1/access/redeem` checks a one-time phone code. The `/web/` shell, `/docs` and `/openapi.json` load without a token.

```bash
curl -s -H "X-Thebe-Token: $TOKEN" http://127.0.0.1:8787/v1/capabilities
```

## Ecosystem & companion services

- Use [Thebe App](https://app.thebe.cc/en/) on iPhone or iPad to manage services, play media, review approvals and chat with your Agent.
- Self-hosted installations can use the built-in notification channels directly. For official push, configure the HTTPS relay URL and `THEBE_PUSH_RELAY_PAIRING=required` in the [deployment guide](docs/DEPLOYMENT.md). Allow notifications and complete Agent verification and App Attest on a supported device. Enroll again after migration.
- See the [website](https://www.thebe.cc/en/) and [documentation](https://docs.thebe.cc/en/) in English or Chinese.

## Safety in short

A token grants full access unless created with `--scope` (see above), which limits it to `/mcp`. Compose publishes the API on host loopback by default. Use TLS for remote access and list extra untrusted hostnames in `THEBE_ALLOWED_HOSTS`. The default permission mode asks before editing files or running commands, shell commands are risk-graded and run in an OS sandbox on a host, tool output and MCP data are treated as untrusted, secrets are redacted, and every call is written to an append-only audit log (`audit.jsonl` in the agent store). [SECURITY.md](SECURITY.md) has the full model and how to report a vulnerability.

## Responsible use

Thebe Agent drives services you run and accounts you hold; it does not provide, host, index, or recommend any content. Some optional integrations connect to downloaders, indexers (Prowlarr), cloud drives, and third-party music services (SQMusic, and an unofficial NetEase API service you run yourself). Those integrations are conveniences for tools you already use.

You are responsible for what you ask Thebe Agent to do with them: make sure you have the right to download, copy, or store the material, and follow the laws where you live and the terms of the services you connect. The maintainers do not endorse or take responsibility for infringing use, and the software is provided as is, without warranty, under the [Apache-2.0 license](LICENSE). Downloads and other writes need your approval by default, and every call is recorded in the audit log, so you can see what ran.

## Documentation

| Topic                                     | Where                                                          |
| ----------------------------------------- | -------------------------------------------------------------- |
| Models, services, MCP, sandboxing         | [Configuration](docs/configuration.en.md)                      |
| Container, upgrade, backup, release check | [Deployment](docs/DEPLOYMENT.md)                               |
| HTTP routes                               | [Thebe Agent HTTP API](docs/CORE-PRODUCT-HTTP.md)              |
| Using a service's own MCP server          | [Provider MCP](docs/PROVIDER-MCP.md)                           |
| Changes                                   | [CHANGELOG.md](CHANGELOG.md)                                   |
| Roadmap                                   | [Agent and Relay checklist (中文)](ROADMAP.md)                 |
| Vocabulary and architecture               | [CONTEXT.md](CONTEXT.md)                                       |
| Contributing and security                 | [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) |

Development checks: `npm run typecheck`, `npm run lint`, `npm run format`, `npm test`, `bash scripts/check-release.sh`.

## License

Apache-2.0. The code is licensed under Apache-2.0; the Thebe name and logo are not part of that license, and do not give you the right to publish a product under the same name.

Contributions need a `Signed-off-by` line; see [CONTRIBUTING.md](CONTRIBUTING.md).
