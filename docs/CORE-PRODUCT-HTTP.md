# Core product HTTP — shipped vs leftover

Date: 2026-10-06.

Ticket recovery is available through `POST /v1/tickets/{id}/retry`. It starts
a fresh checkpoint under the same Ticket and Goal after machinery failure, a
blocked worker, or the checkpoint limit, and revalidates an inferred Ticket's
Mandate first. Completed work is refused; a person-stopped Ticket returns
`409 ticket_stopped`. The same operation is `ticket_control` with
`action: "retry"` for the main Session and raw `/mcp`.

Candidate disposition and routing are available to the main Session.
`POST /v1/decisions/{id}/dismiss` records a separate human disposition without
rewriting the Decision, so the candidate leaves pending attention while its
audit record and source evidence remain. The main Session can also requeue one
recorded Trigger with `trigger_requeue`, producing a fresh Decision under the
current Policy, and remove every Ticket subscription to a Thread with
`thread_unsubscribe`. Attached follow-ups stay with their owning Ticket, and
requeueing does not broaden a Ticket's Mandate.

`GET /v1/tickets/{id}/execution` returns the Ticket's Assignment history,
current checkpoint progress, available controls, pending permissions and
receipt. The receipt includes the latest Report and any open Attention. Use
the same Ticket ID for reply, note, pause, resume, stop and retry.
`GET /v1/tickets?view=execution` returns the same projection for the catalogue.
For new delegations from an app conversation, `ticket.links.sourceSessionId`
identifies the chat that requested the work. Core takes it from the tool's
session. `links.legacyGoalId` identifies the executor. Older Tickets may
omit the source. A requester of `chat` alone cannot identify a conversation.
Direct chat delegation keys are scoped to the conversation. A delegation
with an explicit trigger still deduplicates across chats by trigger ID.
`GET /v1/tickets/{id}/log` returns buffered execution events indexed by
Ticket ID. Request SSE with `Accept: text/event-stream` or `?follow=true`.
Pass the returned `next` value to `?after=` to read newer events. SSE resumes
after the supplied `Last-Event-ID`. Core retains the most recent 50 events.

Existing task notification links resolve the original session ID through
the Ticket catalogue.

### Acquisition placement approval

An AcquisitionJob started by a Ticket worker with `placementApproval: true`
waits at file placement. The
destination directory must exist, and the provider must report a SHA-256
digest for the source file. The Ticket execution receipt exposes the pending
operation in `placementAttention`. Submit `placementId` and
`placementDecision` (`allow` or `deny`) to the Ticket reply route with an
operator token. The pending decision survives Core restart.

Core rechecks the source identity, destination and Mandate before recording
dispatch and sending the copy. The operation can dispatch once. The receipt's
`placementReport` records the decision, dispatch and verification timestamps.
Verification requires the destination digest to match the approved source.
An uncertain result is left for the operator.
On restart, Core reads the destination of a placement that had begun dispatch.
A matching digest verifies the operation. Missing or inconclusive evidence
puts the Ticket in Attention. Recovery preserves the operation ID and performs
only read-back.
New pilot jobs record the installed `media-acquire` Skill's SHA-256 digest
at acquisition and retain it in the placement report across restarts.
The Ticket stop route records a stop before Core accepts another placement
decision. If the provider already received the copy, Core may still verify
the destination and preserve the result and stop time in the same report.
The pilot requires a storage backend that publishes SHA-256 for both paths.
OpenList copies by path. A concurrent source replacement after the final
identity check can race the copy, and read-back detects a changed result.

### Optional classifier comparisons

`PUT /v1/policy` accepts a separate `classifier`. The default is off. Omitting
the field preserves its current value. To enable comparisons with an existing
provider credential, send a provider and a classifier model ID.

```json
{ "classifier": { "providerId": "typesafe", "modelId": "jev-latest" } }
```

To use a configured general chat model instead, explicitly choose `"mode":"chat"`.
Use the provider ID from Core and the full model ID from the provider. The model ID
may contain slashes.

```json
{
  "classifier": {
    "mode": "chat",
    "providerId": "gateway",
    "modelId": "team/chat-model"
  }
}
```

Chat mode asks every rule in a single tool-free request, with a 1,200 output
token limit. Core requires a JSON object with one boolean for each question.
Missing, extra or non-boolean answers and truncated output make the comparison
unavailable. An unavailable native model never triggers a chat request.

Use `{"classifier":null}` to disable comparisons. Configure credentials through
the provider, never in the policy. The usual `model` still performs the assessment.
Changing the classifier alone leaves the Mandate and decision key unchanged.

After a successful assessment in `observe` or `auto`, Core saves the original
Decision before requesting a comparison. It sends the rule texts and up to
20 recent events in this batch. Event fields are source, kind, time and, for
container health, container name. Payloads, download IDs, channel addresses,
prior Tickets and diagnostic details stay out of the request. Rules and container
names may themselves be sensitive. The comparison consumes the background
token budget and can reduce the budget available for later work.

Read `classifierComparison` on `GET /v1/decisions` or
`GET /v1/decisions/{id}`. It can be absent while pending, after a restart
interrupted a comparison, or when the original assessment was skipped or
unavailable. Core never replays a comparison on startup. Results expire with
their Decision.

- `agree` and `disagree` compare every rule by ID against the original
  `matchedRuleIds`. Each item in `rules` contains `ruleId`, `assessed` and `classified`.
  Native results include `probability` and an inclusive threshold of 0.5.
  Chat results have `mode` set to `chat` and omit probabilities and thresholds.
  A difference is evidence for review. It cannot change acceptance or permissions.
- `unavailable` includes a reason. Core skips overlapping requests (`busy`)
  and exhausted budgets (`daily_budget`), cancels on policy change or quiesce
  (`cancelled`), and aborts at ten seconds (`timeout`). Unsupported models,
  provider failures and invalid probabilities yield `unavailable`.
- Results identify the provider and model and include `elapsedMs`. When reported,
  `usage` includes tokens and optional USD cost. Missing pricing is unknown.

### Source follow-ups

For an active Ticket, an admitted follow-up on a subscribed Thread joins the
next isolated checkpoint. This covers GitHub comments and Feishu group messages
when the corresponding unaddressed-message option is enabled. Explicit
mentions and Feishu direct messages continue to route through the main Session.
Core selects active Tickets through its
existing Source admission rules and uses checkpoint boundaries for delivery.

A replacement Assignment receives an Input left pending by an interruption.
Completed worker checkpoints advance the saved Input cursor. Core queues a
fixed acknowledgement when it prepares the checkpoint. The worker may include
one plain-text `sourceReply` in its Report, addressed by the Input sequence
from that checkpoint. That answer goes only to the Input's recorded Channel.
Completion uses the Ticket's recorded destinations. Outbound answers and
results strip tool logs and redact recognized credentials.

The app's durable outbox holds later notices behind a retry at the same
destination. Retries reuse the same GitHub comment marker or Feishu UUID.
GitHub checks existing comments and Feishu deduplicates within its provider
window. The app retains its existing notification policy
for attempts whose outcome was unknown at process exit. The app also applies
its configured quiet hours and notification rate limits.

## Runtime loading updates (2026-10-08)

Sessions expose tools through the active runtime and its configured MCP
integration. Existing approvals still gate execution. Skills
remain metadata-first resources. This does not require an MCP server for built-in
capabilities.

The owner reads `GET /v1/subagents/profiles` for the roster. With
`expertSettings: 1`, `GET /v1/subagents/profiles/{name}` also returns the
instructions for an editable global profile. Save with `POST /v1/subagents/profiles`
and set `createOnly: true` for a new profile. A collision returns 409.
The optional `model` contains `providerId` and `modelId`. A per-run `maxTokens`
budget counts input, output and cache writes at turn boundaries. A single
turn can exceed the limit. Missing accounting prevents a budgeted run from
continuing. Tool access remains constrained by the parent.

Custom `.thebe/agents/*.md` profiles may declare `allowWrites: true` alongside
`tools: [write, edit]`. The default remains false and writes still request parent
session approval. A profile's `maxTurns` is a per-child budget with no fixed
upper bound. Reaching it ends that child's turn and sends its workspace state to
the Goal's reviewer; the Goal continues with another checkpoint when work
remains. Provider configuration rejects `maxTokens` larger than `contextWindow`
when both are supplied.

CLI session creation follows the configured model and no longer supplies a fixed
OpenCode fallback. OpenCode-specific environment bootstrap and model shorthand
are removed; explicit provider/model references use the generic provider path.

## Current workspace additions (2026-10-06)

Durable Goal schedules now expose `GET/POST /v1/schedules`,
`GET/PUT/PATCH/DELETE /v1/schedules/{id}` and `POST .../{id}/run`.
Create/edit accepts `title`, `goal`, ISO `startAt`, an optional `model` (`providerId` + `modelId`; each occurrence's Goal session, workers and reviewer use it, omitted means the host default), optional `criteria`,
`maxIterations` (a positive integer, no fixed upper bound; default 8) and
`intervalMinutes` (5–525600). Omit the interval
for a one-shot schedule. `acceptMode` is `auto` (default) or `observe`: an observe occurrence runs read-only (the worker has no edit, write or shell tool) and reports what it found and would do. The Goal it starts carries `observe: true`. PATCH accepts `{ enabled: boolean }`. Dates include
a timezone; recurrence uses elapsed minutes, not calendar-day or DST rules.
A client can create/edit, pause/resume, delete, run-now and follow the linked Goal/log. Run-now does not change the next scheduled occurrence. Schedule
deletion does not delete or cancel the resulting Goal.

Schedules persist atomically under `{agentStoreDir}/schedules/schedules.json`
(maximum 200). Bootstrap provides a store directory; library embedders that
omit it have an in-memory schedule store. The Agent owns the scheduler; HTTP
never owns a timer or an execution loop. Each Goal occurrence creates a fresh session
and goes through the existing Goal/subagent lifecycle, including approvals.
Quiesce stops the scheduler. Core downtime dispatches at most one due occurrence
and skips backlog; active or paused prior Goals prevent overlap. A reservation
is persisted before dispatch. Interrupted reservations are surfaced for manual
inspection and never replayed automatically. One Core process must own a given
store directory.

For zero-token checks on the same timer, see [Deterministic inspections](#deterministic-inspections).

qBittorrent is an additional native task source. Configure
`THEBE_QBITTORRENT_URL`, `THEBE_QBITTORRENT_USERNAME` and
`THEBE_QBITTORRENT_PASSWORD` in the Core environment. The adapter retains its
authenticated cookie internally, lists up to 100 recent torrents, and uses v4
pause/v5 stop for explicit task control. Finished downloads produce an
allow-listed completion result, excluding save paths and credentials.
`task_output` is now an Artifact kind. Terminal provider task outputs are
redacted, bounded and persisted once per provider/session task identity; task
snapshots expose `artifactId`, never raw output. Clients can filter this
kind and open its content from task details. Existing Artifact retention
limits still apply. Authorization/Proxy-Authorization Bearer and Basic tokens
are redacted in logs and Artifact content.

This page records the product HTTP surfaces shipped on `dev`. Delivery still only calls `ThebeAgent`; raw `/mcp` stays the integration surface (see "Raw `/mcp` contract" below).

## Permission modes (2026-10-14)

One setting decides how much a session may do without asking: `plan`, `manual`, `auto`, `acceptEdits`,
`bypassPermissions`. Auto uses a separate model review for gated calls. Unknown modes return `400`.

- `GET/PATCH /v1/settings/permissions` — the host default, `{ "mode": … }`.
  `bypassPermissions` is rejected here with `400`. Use an interactive session override.
- `GET /v1/session/{id}/permissions` — `{ thebeSessionId, mode, inherited }`;
  `inherited` is true when the session has none of its own.
- `PUT /v1/session/{id}/permissions` with `{ "mode": "plan" | … | null }` — sets
  the mode of one session (`null` returns it to the host default) and answers
  `{ thebeSessionId, mode }`. `bypassPermissions` does not need `THEBE_FULL_ACCESS`.
- `GET /v1/settings/full-access` — `{ allowed: true }`. The old host gate is gone.
- `POST /v1/session/{id}/full-access` with `{ "enabled": boolean }` — the older
  form: `bypassPermissions` on or off. Answers `{ thebeSessionId, fullAccess }`.

`GET /v1/session/{id}` carries `permissionMode` when the session set its own, so
a client can show a persistent indicator. A subagent, a scheduled occurrence, a
background goal, an `/mcp` caller and a non-interactive turn take the host
default, not the session's own mode.

## Session command route (2026-10-14)

`GET /v1/session`, `GET /v1/session/{id}` and `GET /v1/session/{id}/children`
carry the same run state: `status` is `idle`, `running`, or
`awaiting_permission`, and `streaming` is true while the turn is held. A client
that loses the prompt response can poll the single session instead of treating
an empty-looking transcript as finished.

`GET /v1/session/{id}/fork-points` lists the user turns that can anchor a Pi
fork. Pass a returned `entryId` as `messageId` to `POST /v1/session/{id}/fork`.

## Model usage

Usage days, budgets, cost alerts and operations reports follow the server's
local calendar. Containers default to UTC, so set `TZ` to change it. Rows
recorded by earlier versions keep their UTC day.

`GET /v1/usage/tokens?days=30` returns `generatedAt`, `totals`, ascending
`history` (including empty days) and `models` grouped by `providerId` and
`modelId`. The window includes today and accepts 1–365 days. Each row reports
`runs`, uncached `input`, `output`, `cacheRead`, `cacheWrite`, their token
`total`, and the runtime's estimated USD `cost`. Unpriced runs contribute
zero to the estimate. It is not a billing statement.

Thebe Agent records new usage entries at completion, including partial runs
that reported usage. Each model used in a prompt contributes one model run.
Entries without model information appear under `unknown`. A repeated entry
does not add a charge. Forks exclude the history they inherit. Chat, subagents,
automated prompts, summaries and model tests contribute. Queued follow-ups
share the running prompt.
Processes sharing `THEBE_AGENT_STORE_DIR` share the last 365 days of aggregates
in `usage/tokens.sqlite`. The ledger uses digests to detect duplicate entries.
It stores no transcript or raw session identifiers.
Deleting a session leaves the aggregate intact. Older conversations are not
backfilled. The separate `GET /v1/usage/summary` remains background-only.

When present, `attribution` provides independent `session`, `task`, `expert`
and `rule` breakdowns of the selected window. Each contains `rows`
(up to 50 sets of totals with an `id`, ordered by estimated cost then tokens),
`truncated` (more recorded groups exist) and `other` (the remaining totals,
including unknown, ambiguous, legacy and overflow usage). Each breakdown
reconciles with `totals` separately. Adding dimensions would count the same
usage multiple times. Check `unpricedRuns` for incomplete estimates and
`fallbackRuns` for configured rates.

IDs are stable pseudonyms such as `session-0123456789abcdef`. Only
`thebe-main` and built-in expert names have readable aliases. Treat
pseudonyms as report labels, never as resource IDs. Workers count toward
their parent session and expert. Task groups use the linked Ticket or,
for unlinked workers, the worker run. Rule groups include only Tickets
with one matched rule. Core keeps up to 1,024 groups per dimension per
day. See [ADR 0011](adr/0011-usage-costs.md).

## Web accounts and phone pairing

For initial `admin` sign-in, `POST /v1/access/login` with `username` and `password`
returns `{"mustChangePassword":true}` without a session token. Repeat the request
with those credentials and a different `newPassword` of at least 8 characters.
Only the initial account accepts this field. After the change, the server returns
a Web token and rejects the initial password.

The owner key or a live Web session can GET `/v1/access/directories` to list
resolved server paths for config, workspace, outputs, agent, sessions and store.
The response contains no file contents, credentials or directory listings.

An active Web session can POST `password` and `newPassword` to
`/v1/access/password`. A successful change preserves the username and revokes
all Web sessions and pending pairing codes. Sign in again with the new password.

Web and phone access use the main listener under `/v1/access`. POST JSON to
`/login` with username and password for a temporary Web key, or `/redeem` with a
single-use code for a full-access phone token. The owner key can set or reset
the Web account at `/account`. The owner or an active Web session can GET
`/v1/access` for phone names and creation times, POST to `/invite` or `/cancel`,
and POST a phone name to `/revoke`. POST `/logout` ends the current Web session.
Use the returned token as `X-Thebe-Token`. Phone pairing codes expire after 120 seconds or on restart.
Web sessions survive restart up to their original eight-hour deadline. The
account stores at most 12 token digests with absolute expiries. An account reset
replaces this list, and a rotated owner key invalidates the account.
Neither phone credentials nor scoped MCP keys can enroll additional devices.

See the [Web and TUI guide](CORE-WEB-TUI.md) for Web sections and terminal entry points.

`POST /v1/session/{id}/bash` with `{ "command": string }` runs one command in that session's
workspace and returns `{ exitCode, cancelled, output, truncated }`. It exists for a client whose own
agent has no shell: the client puts the command in front of the user, and only after approval sends it
here. Core cannot see that approval, so the host gate is the control:

- **Off by default.** `THEBE_REMOTE_BASH=on` (or `allow`/`true`/`1`/`yes`) turns it on; otherwise `403`
  `remote_bash_not_allowed` and nothing runs. A client cannot enable it for itself.
- **The command guard always applies**, even if the host turned it off for model tool calls. A command
  rated critical, or dangerous (which the guard would only ask about), is refused with `403`
  `command_refused`; there is no remembered-approval path.
- **Same execution chain as the Pi `bash` tool** (`executeBash`): the host OS sandbox
  (`@anthropic-ai/sandbox-runtime`, off in a container or when `THEBE_SANDBOX=off`) and the sanitized environment. The command is not added to the transcript.
- Output is redacted and cut to its last 30 000 characters (`truncated: true`).
- Every call is audited as `session.bash` with the parameter hash (never the command text) and a result
  of `ok`, `error` or `denied`; a host that has the gate off writes nothing.
- It is not available through `/mcp`, capability invoke or `POST /v1/session/{id}/prompt`.

## Shipped

General web search (2026-10-06, reworked 2026-10-14): when `THEBE_WEB_SEARCH_URL` points to a
SearXNG instance with JSON output enabled, the composition root supplies `web_search` for
model-selected queries on any topic; a root URL uses `/search?q=…&format=json`. Without that
variable Core offers no `web_search` (the public Bing RSS default was removed: poor results, no
uptime guarantee). For web search without running SearXNG, configure a search MCP server instead,
for example Parallel's keyless `https://search.parallel.ai/mcp` (`web_search` and `web_fetch`,
`"exposure": "deferred"`); queries and fetched URLs then go to that provider.

Create or PATCH a session with labels containing `"thebe.webSearch": "false"` to switch
`web_search` and built-in music research off for that session; a missing or other value leaves
them on. Permission is read on each execution, so disabling it preserves conversation history.
Preserve other session labels when updating this value. Results contain bounded titles, excerpts,
source URLs and retrieval time. Remote content is untrusted, and failed searches are surfaced as
tool errors. This label does not change independently configured MCP permissions or
model-provider network access.

Research is budgeted per answer because every result is resent on later turns: at most 5 results of 500 characters per `web_search`, and within a three-minute window at most 8 `web_search` and 6 `music_research` lookups (12 combined), never the same query twice. Beyond that the tool returns a note telling the model to answer from the evidence it has and say what is unverified.

Local verification update (2026-10-06): provider configuration supports
credential-redacted GET, PUT and DELETE at `/v1/provider/{providerId}/config`.
PUT with `createOnly: true` rejects an existing ID with HTTP 409.
`POST /v1/provider/{providerId}/check` accepts `baseUrl`, `api` and optional
`apiKey`. It returns discovered `models` without saving the draft. Supplying
`modelId` sends a short, potentially billable probe and returns `latencyMs`.
Saved credentials are reused only for the same endpoint and API format.
Model discovery with `/v1/model?provider=…&refresh=true` queries that configured
provider's model endpoint. Its response contains IDs currently advertised to
the configured credential. Local listings also retain configured aliases, so
presence in a local listing alone cannot prove an ID still works. Explicit custom definitions remain editable, and
deleting a custom provider removes its stored credentials and legacy overrides.

`GET /v1/main-session/model` returns `{model: {providerId, modelId}}` or
`{model: null}` when no choice is available. `PUT` accepts `{providerId, modelId}`
from the available catalog. Before the first message, this saves the selection
without creating a session. Later changes update the existing session. Maintenance
blocks writes. `POST /v1/provider/{providerId}/test?model=…` probes that exact
URL-encoded model ID in memory and requires a nonempty reply. The response
includes `latencyMs`. Omitting the query preserves the provider-level test.

`POST /v1/model/preview` accepts `{providerId, modelId, text}` with at most
24 KiB of UTF-8 text. Pi answers in an isolated, tool-free session without
installed packages. The result contains `text` and `latencyMs`. Usage is
metered. The request does not access or modify the main conversation.

Optional personal music sources are read-only and enabled by environment variables:
`THEBE_NETEASE_API_URL` (a NeteaseCloudMusicApi service, no login) registers
`netease_music` (search, lyrics, comments, playlist, toplist), and
`THEBE_SQMUSIC_URL` + `THEBE_SQMUSIC_USERNAME` + `THEBE_SQMUSIC_PASSWORD` registers
`sqmusic_search` (plugins, search, download-task list). SQMusic's own `/mcp` endpoint
is not reachable through its web proxy, so Core calls its `/api/*` routes directly and
re-logs in once when the token is refused. `sqmusic_download` queues one song (`plugin`, `id`, the `query` it was found with, optional
`quality`), or with `kind: "album"` every song of one album (the album's `id`, at most 60
songs, SQMusic's default quality; `sqmusic_search` takes `kind: "album"` to list albums). It is a write: it is in the session's approval list, is listed as
`approval: required`, and direct capability invocation or `/mcp` refuses it with 403 like the
Navidrome playlist writes. Core re-searches to get SQMusic's own record (so the model cannot
supply one), rejects a quality the search did not offer, never queues an artist's catalogue or
more than one album at a time, and reads the task back from SQMusic. Results are bounded and remote text is untrusted data.
Download buttons in a client are user actions, not agent calls.

The composition root supplies the read-only `music_research` capability even
without a local music server. Agent tools, capability discovery and invocation
share its contract. MusicBrainz and Wikipedia adapters return bounded candidate
metadata, introductions, links and partial-source errors. Remote text remains
untrusted evidence; the prompt requires matching artist/recording identity and
does not authorize playback from a request for an introduction.

Session background-task queries return the same `ProductBackgroundTask` fields
as Activity, including `sessionId`, provider/kind, errors and resource handles.
Provider task session handles (`provider-arcane`, etc.) identify a provider's
task collection, not a conversational transcript.

Model failures reject the prompt request and publish an `error` log event.
An upstream rejection must not become a successful assistant reply. Pi retry
boundaries do not terminate the log stream; `session_end` is emitted once after
the runtime settles successfully.

Ticket records include `assignments` in dispatch order. Terminal
Assignments carry a `report` with `state`, `summary`, `at`, and, when available,
`evidence` and `artifactId`. A retry or a Source attachment that reopens work
appends an Assignment and preserves earlier Reports. For older Tickets, Core
can fill in the latest missing Report when its terminal execution snapshot is
still available. The same history is returned by `ticket_get` over MCP.
When startup recovery resumes an interrupted executor, it ends the original
Assignment with `endedReason: "host_restarted"` and records the resumed
checkpoint under a new Assignment on the same Ticket. The recovery checkpoint
receives guidance to inspect external state and receipts before repeating an
action. Deliberate pauses, a person's stop, and pending Attention are respected.

A worker or reviewer run that fails (provider, auth, runtime) ends the Ticket's execution at once as `failed`, with the run's error in `error.message`, instead of retrying until the checkpoint limit. Before a paused Eval-created Ticket resumes, the current Policy, Source and inferred service scope are rechecked; denial keeps it paused and returns `409 ticket_mandate_invalid`. The execution also carries an optional `watchdog` (`state`, `reason`, `action`, `since`, `at`, optional `summary`); when it pauses for the person it is `person / stalled`. A terminal execution with an isolated worker/reviewer report links a bounded `report` Artifact through `artifactId`, and execution state and report Artifacts survive Core recreation. `updatedAt` advances with lifecycle events so Activity ordering and time filters stay useful while work is running.

| Surface                     | HTTP                                                                                                                                                                                                                                                                                                                                                                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Capability discovery        | `GET /v1/capabilities`                                                                                                                                                                                                                                                                                                                                                              | Product metadata: category (`files`, `media`, `downloads`, `containers`, `automation`, `diagnostics`, `compute`, `storage`, `network`, `photos`, or `other`), provider/source/service, permission, `resourceKinds`, `execution`, `background`, `destructive`, `outputKind`. The optional Navidrome provider contributes `navidrome_*` media capabilities; playlist writes are approval-gated and cannot be invoked directly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Capability invoke           | `POST /v1/capabilities/{id}/invoke`                                                                                                                                                                                                                                                                                                                                                 | Through `ThebeAgent.invokeCapability` → policy/tools. Direct `{ type: result, artifactId }` or background `{ type: run, runId }`; every direct result is retained as a bounded `report` Artifact. `container_restart` and `approval=required` return 403; use `POST /v1/action`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Capability run              | `GET /v1/capabilities/runs`, `GET /v1/capabilities/runs/{runId}`, `GET /v1/capabilities/runs/{runId}/log`                                                                                                                                                                                                                                                                           | Durable snapshots under `{agentStoreDir}/capability-runs`; terminal runs and results survive Core recreation. Runs that reach a terminal state during execution link a bounded `report` Artifact when Artifact storage is available; failed runs retain a redacted error in both the Run and its report. Recovered terminal snapshots expose `recovery: restored`; queued/running runs owned by an older Core instance expose `status: interrupted`, `recovery: interrupted`, and an interruption error. Capability runs are never silently resumed. The log route returns the current snapshot as JSON by default or `capability_update` SSE snapshots when `Accept: text/event-stream` is requested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| App-control calls           | `GET /v1/session/{id}/client-tools`, `GET/POST /v1/session/{id}/client-tools/{requestId}`                                                                                                                                                                                                                                                                                           | Core's `app_settings_read`, `app_settings_update`, `app_service_add` and `app_open` tools run in the paired Thebe App. A write first emits `permission_requested`; after approval Core records a pending call and blocks until the App fetches its exact arguments and posts the real result. The Session log contains only the request id and a redacted summary, never credentials. A request is single-use and times out if no App answers. The bridge cannot execute any other local tool.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Ticket reply / review       | `POST /v1/tickets/{id}/reply`                                                                                                                                                                                                                                                                                                                                                       | Body `{attentionId, answer?, decision?}`. Answers the one open Attention on the Ticket's execution (a worker's question when the Ticket was created with `allowAsk`, or a finished result when it has `reviewBeforeDone`): `answer` for a question; `decision: "accept"` or `"reject"` (with an `answer` saying what to change) for a review. `409 attention_stale` / `attention_none` / `attention_open` (plain resume) / `ticket_mandate_invalid` (an Eval Ticket no longer follows the current Policy), `400` for an empty answer. Activity shows such a Ticket as `stage: person`, `reason: answer`/`review`, with no age-out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Metrics summary             | `GET /v1/metrics/summary?days=30`                                                                                                                                                                                                                                                                                                                                                   | Read-only, computed per request from Goal runs, Activity records and the audit log: Goal outcomes (succeeded, failed, blocked, cancelled, running, paused), observe-only count, completion time p50/p95, approval wait p50/p95, and `/mcp` calls by caller. Autonomous token accounting is the durable, separate background usage surface below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Background usage / budget   | `GET /v1/usage/summary`, `PUT /v1/usage/budget`, `POST /v1/usage/budget/suggestion`                                                                                                                                                                                                                                                                                                 | Durable server-local-day accounting for autonomous work only: input + output + cache-write count toward the limit, cache-read and estimated USD cost are reported, and personal chat is excluded. `GET` returns `budget.periods` for `day`, `week` (from Monday) and `month` with `start`, `limit` (`null` when unset), `used`, `remaining`, `resetsAt` and `paused`; `budget.remainingTokens` is the smallest remainder, and while paused `pausedPeriod` and `resetsAt` name the reset that lets work resume. It also returns pause state, recent history and an optional one-time suggestion of twice the 15-day daily p95. `PUT {dailyTokens?, weeklyTokens?, monthlyTokens?, thresholds?}` changes only the fields sent; limits are non-negative integers, `null` removes the weekly or monthly limit, and zero pauses autonomous model work. Work pauses when any configured limit is spent, and threshold notices are sent once per period. `POST {action:"accept"\|"ignore"}` resolves the suggestion. Writes are refused while quiesced. At the limit Eval still gates events but records `unavailable` / `daily_budget`, accepts no Ticket, and sends one push per spent period; work resumes at the reset of the spent day, week or month.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Activity feed               | `GET /v1/activity`, `GET /v1/activity/{id}`                                                                                                                                                                                                                                                                                                                                         | Typed union of Approval, Receipt, read-only Diagnosis, Goal, Capability Run, Worker, and Background Task items. Every item carries a derived `stage` (`person` with `reason` `approval`/`failed`/`blocked`/`answer`/`review`/`stalled`, `working`, `idle`, `ended`; a failed Goal, restart receipt or capability run stays `person` for 24 hours; a question or review does not age out; a Watchdog-paused Goal is `stalled`; a failed background task or a service's failed transfer is `ended`) and `stage` filters like `group`: `?stage=person` is the list of things that need the person. Supports `group`, `source`, `stage`, exact `status`, inclusive `updatedAfter`/`updatedBefore`, bounded `limit`, and opaque `cursor`/`nextCursor`; filtering happens before pagination and ordering is stable by `updatedAt` plus id. Diagnosis items retain their ActivityRecord and bounded Artifact link; pending restart recommendations remain Approval items. Capability Runs keep their source `runId`, Workers keep their `ProductWorker` source link without the parent transcript, and Background Tasks keep their source task id plus parent session id. Pi detached Bash snapshots survive runtime recreation; OpenList provider tasks and Arcane provider activities are read from the provider's durable task API with `provider`/`kind` metadata, and a provider task may carry a bounded `resource` handle (`kind`/`provider`/`id`) so a client can deep link to the provider-native object. Runtime and provider tasks use the existing stop/stop-all session seam. Queued/running items are `running`, terminal items are `recent`.         |
| Tickets                     | `GET/POST /v1/tickets`, `GET /v1/tickets/{id}`, `GET /v1/tickets/{id}/execution`, `GET /v1/tickets/{id}/log`, `POST /v1/tickets/{id}/reply                                                                                                                                                                                                                                          | note                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | pause | resume | stop | retry` | Newest first. A Ticket is one authorised unit of work with a Mandate, Thread subscriptions and ordered worker inputs. `POST /v1/tickets` accepts `{task, idempotencyKey, criteria?, maxIterations?, observe?, allowAsk?, reviewBeforeDone?, threads?}` and is idempotent by caller and key; `threads` subscribes the Ticket to named resources (`["resource:container:emby"]` or `[{kind: "container", id: "emby"}]`) in addition to the requester's own thread. Reply answers Attention or resolves one pending permission; note adds guidance for the next checkpoint without interrupting the active one. Pause, resume, stop and retry act on the linked executor and return the updated `TicketTask`; invalid transitions are `409 invalid_transition`. Retry starts a fresh checkpoint only after failed, blocked or checkpoint-limited work. The log route returns bounded JSON activity or `follow=true` SSE snapshots. `assignment` reports the executor's `state` (`pending`, `running`, `waiting`, `ended`), `goalId` and isolated `agentRuns`; it is derived from execution status, not a second Ticket state store. Reads, controls and MCP Ticket tools wait for startup recovery of interrupted executions. The Goal behind a Ticket is internal; status, report, receipt and Attention are read through the Ticket. All writes are refused while quiesced. |
| Policy                      | `GET /v1/policy`, `PUT /v1/policy`                                                                                                                                                                                                                                                                                                                                                  | The rules Eval weighs events by. Body for `PUT`: any of `rules` (plain strings, at most 20 of 500 characters), `acceptMode` (`observe` default, `off`, or `auto`), `model` (`{providerId, modelId}` or `null`); what is left out stays. The response also lists `modes`, so a client offers `auto` only where it exists. Nothing acts until the person picks `auto`; then a positive assessment is taken on as a Ticket (see Tickets). `400 invalid_policy` for bad input; refused while quiesced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Decisions                   | `GET /v1/decisions` (`?thread=`, `?limit=`, `?candidateOnly=true`), `GET /v1/decisions/{id}`, `POST /v1/decisions/{id}/accept`, `POST /v1/decisions/{id}/attach`, `POST /v1/decisions/{id}/dismiss`                                                                                                                                                                                 | What Eval decided, newest first. With `candidateOnly=true`, Core filters for undismissed candidates before applying the limit (up to 200). `ignore` with `wouldAccept: true` is a candidate Core would have taken on in observe; `unavailable` is never a no. A positive candidate carries matched rule text, proposed intent, derived Ticket links and dismissal disposition. Accept creates one explicit Ticket; attach routes the events into an explicitly named Ticket; dismiss records a separate human disposition without rewriting the Decision. A dismissed candidate leaves pending attention but can still be explicitly accepted later. Other create, update and delete operations return `405`, and writes are refused while quiesced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Source health               | `GET /v1/health`                                                                                                                                                                                                                                                                                                                                                                    | Present when at least one Source is enabled. `capabilities` includes `sources`; `sources` lists each configured Source's `id`, `scope`, `state` (`starting`, `healthy`, `failing`), `consecutiveFailures`, and when available `lastAttemptAt`, `lastSuccessAt`, `lastFailureAt`, `lastError`. A successful read clears the failure count and latest error. A requested but unconfigured `download-completed` Source remains visible as `failing`. When the OAuth gateway is configured, `capabilities` also includes `mcp-oauth`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Workers                     | `GET/POST /v1/subagents`, `GET /v1/subagents/profiles`, `GET /v1/subagents/{runId}`, `POST .../cancel`, `GET .../log`                                                                                                                                                                                                                                                               | Product object is `ProductWorker` mapped from `SubagentRun`. No parent transcript. The log route returns bounded JSON activity by default or sanitized `worker_update` SSE snapshots when `Accept: text/event-stream` is requested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Runtime pending permissions | `GET /v1/permissions`, `GET /v1/permissions/{id}`, `POST /v1/permissions/{id}/resolve`                                                                                                                                                                                                                                                                                              | Redacted tool input. Remember scopes: request/tool/conversation. **Not** Activity Approvals. Session `POST /v1/session/{id}/permission/{permissionId}` remains.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Skills                      | `GET/POST /v1/skills`, `GET/PATCH/DELETE /v1/skills/{name}`, `GET/PUT /v1/skills/{name}/content`                                                                                                                                                                                                                                                                                    | List/get/enable/disable and import a new workspace skill from SKILL.md content. Imports start disabled, cannot overwrite an existing name, and are bounded to 1 MiB. `PUT .../content` rewrites an installed workspace or user SKILL.md in place; the frontmatter name cannot change, entries without a real skill file stay read-only, and an enabled skill's recorded version is refreshed before idle sessions reload. `DELETE` removes a skill only when its resolved file is under an allowed user skill root; it disables the resource, removes the file, and reloads idle sessions. Built-in resources, missing files, and symlinks resolving outside those roots cannot be removed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| MCP inventory and lifecycle | `GET/POST /v1/extensions/mcp/servers`, `PATCH /v1/extensions/mcp/servers/{name}`, `DELETE /v1/extensions/mcp/servers/{name}`, `GET /v1/extensions/mcp/tools`                                                                                                                                                                                                                        | Add a new HTTP or executable server to the workspace config in a disabled state, then enable it explicitly. Names cannot overwrite existing servers; responses omit credentials. Server configuration and enable/disable state persist when the registry is recreated. `status` is the configured state only (`disabled` or `configured`); probe results live separately under `/v1/machines/services`. Pi consumes this inventory through its MCP extension. `DELETE` removes a server from the same workspace file that registration writes, drops its persisted enable state, and refreshes idle conversations (404 when unknown, 409 `mcp_server_not_removable` when the server is defined only in another config file such as the global one or `.mcp.json`, 503 while quiesced); editing an existing server's connection stays out of scope. Raw `/mcp` stays for integrations; advertised Core capabilities remain callable there through the Agent seam with the same typed-resource validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Enabled resources           | `GET /v1/resources/enabled`, `PUT/DELETE /v1/resources/enabled/{id}`, `POST /v1/resources/enabled/artifact`                                                                                                                                                                                                                                                                         | Agent context resources (`skill` / `extension` / `prompt`), not a client resource database. Selections persist through the Thebe config across Core recreation; the explicit POST captures a bounded `resource_list` Artifact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Permission mode             | `GET/PATCH /v1/settings/permissions`, `GET/PUT /v1/session/{id}/permissions`                                                                                                                                                                                                                                                                                                        | `plan` \| `manual` \| `auto` \| `acceptEdits` \| `bypassPermissions` (session only).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Full-access gate            | `GET /v1/settings/full-access`, `POST /v1/session/{id}/full-access`                                                                                                                                                                                                                                                                                                                 | Always selectable, session-scoped. `THEBE_FULL_ACCESS` is ignored. Skips routine prompts while retaining the host sandbox and command guard. Never inherited by subagents, schedules, background goals, `/mcp`, or non-interactive turns. `GET /v1/session/{id}` carries `permissionMode` for a client indicator.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Agent settings              | `GET/PATCH /v1/settings/agent`                                                                                                                                                                                                                                                                                                                                                      | Effective auto-compact/summary settings, bounded delay, permission mode, concurrency limits, and guarded paths. Mutable fields are auto-compact/summary/delay, `instructions`, `sandboxEnabled` and the sandbox host lists; a container or `THEBE_SANDBOX=off` refuses a sandbox change with `400`. Concurrency changes report `409 restart_required`. Each value includes a `sources` entry and the response reports `persistence.enabled`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| File storage settings       | `GET/PUT /v1/settings/storage`, `POST /v1/settings/storage/test`                                                                                                                                                                                                                                                                                                                    | The `storage` section of `~/.thebe/config.json`, available even when no agent is configured. `GET` returns the config path, source (`config`/`env`/`none`), default id, backends and issues; secrets are redacted to `hasToken`/`hasPassword`. `PUT {backends, default?}` replaces the list: an omitted secret keeps the stored one for the same id and type, `default: null` selects the first backend, and omitting `default` keeps the current one. `POST {id?}` lists `/` on one or every backend (404 for an unknown id). Every `files_*` tool call re-reads this section, so changes apply without restarting Core or reopening a session; OpenList acquisition and transfer providers still capture credentials at startup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Artifacts                   | `GET /v1/artifacts`, `GET /v1/artifacts/{id}`, `GET /v1/artifacts/{id}/content`                                                                                                                                                                                                                                                                                                     | Bounded Core-owned metadata/content with kind, session/run/resource links, filters, atomic persistence, server-side redaction, and bounded retention. Operation receipts, Diagnosis runs, enabled-resource snapshots, direct/background Capability results, terminal Goal reports, and terminal Worker reports are producers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Audit log                   | `GET /v1/audit`, `GET /v1/audit/{id}`                                                                                                                                                                                                                                                                                                                                               | Read-only redacted records with bounded pagination, filters, and stable detail lookup; raw parameters are never returned.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Isolation posture           | `GET /v1/system/isolation`                                                                                                                                                                                                                                                                                                                                                          | `inContainer`, the effective sandbox mode, whether the host OS sandbox (`off` or `os`) is **enforced** (`fallback` is always false; a missing dependency refuses commands), the command guard, the workspace boundary, and the Docker guard, plus a `warnings` array for every relaxed safety layer (any-Host). A host sandbox that cannot start is `enforced: false` with a `reason`, and `thebe doctor` exits 1. The same report is printed by `thebe doctor`. Read-only, token-gated.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Push device registration    | `GET/POST /v1/devices`, `DELETE /v1/devices/{registrationId}`                                                                                                                                                                                                                                                                                                                       | Durable, token-redacted device registrations with notification categories, stable token-derived ids, and de-registration. APNs delivery remains an optional external relay.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Notification channel config | `GET/PUT /v1/notifications/config`                                                                                                                                                                                                                                                                                                                                                  | Owner-only channel credentials for adapters whose address is only a destination. Reads return masked secret fields plus the editable field catalog; a PUT restores untouched masked values, writes `notification-config.json` with mode 0600, and rebuilds adapters without restarting Core.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Notification channels       | `GET /v1/notifications/channels`                                                                                                                                                                                                                                                                                                                                                    | The adapter catalog the App renders: id, label, description, address fields, capabilities, whether the host registered the adapter, and a `setup` hint when it did not. It covers native transports (webhook, Slack, Discord, Telegram, Teams, Google Chat, Mattermost, ntfy, Bark, Feishu, DingTalk, WeCom, SMTP, Pushover, Gotify, Matrix, Nextcloud Talk, Signal, WhatsApp, LINE, Zalo Bot, Twilio, BlueBubbles, Synology Chat, Twitch, IRC, Apprise) and a bound two-way IM chat (`im`; a proactive channel sends directly, while a reply-only channel uses its latest inbound anchor inside the window). Read-only, token-gated.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Notification settings       | `GET/PUT /v1/notifications/settings`                                                                                                                                                                                                                                                                                                                                                | Per-target channel, categories (`all` or the fixed category list), `minPriority`, quiet hours, digest policy, and enabled state. Credentials-shaped address fields and URL query secrets are masked on read. Writes validate the whole document and store it owner-only; refused while quiesced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Notification delivery       | `GET /v1/notifications/status`, `POST /v1/notifications/test`, `POST /v1/notifications/send`                                                                                                                                                                                                                                                                                        | Status is per target (`pending`, `dropped`, `unknown`, `digestPending`, `lastSentAt`, latest error/drop) and never includes a body. `test {targetId}` sends one notice directly. `send` accepts `{id?, category, priority, title, body, deepLink?, ticketId?, goalId?}` and queues one durable entry per selected target; `202` returns the accepted target ids. A send interrupted by restart is recorded as `unknown` and never replayed. Writes are refused while quiesced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Push outbox                 | `GET /v1/health`                                                                                                                                                                                                                                                                                                                                                                    | Present only when a relay is configured. `push` reports `pending`, `consecutiveFailures`, `dropped`, and when available `lastError`, `lastFailureAt`, and `lastDrop {id, reason, at}`. Notices are durable and ordered per Ticket/device; relay outages retry indefinitely, transient failures drop after three attempts, and permanent refusals drop immediately.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Two-way IM channels         | `GET /v1/im/platforms`, `GET/POST /v1/im/channels`, `DELETE /v1/im/channels/{channelId}`, `POST /v1/im/channels/{channelId}/test`, `POST /v1/im/logins`, `GET/DELETE /v1/im/logins/{loginId}`, `POST /v1/im/logins/{loginId}/code`, `GET /v1/im/status`, `GET /v1/im/conversations`, `POST /v1/im/bind`, `DELETE /v1/im/bind/{bindingId}`, `POST /v1/im/send`, `POST /v1/im/recall` | A platform registry and adapter seam with Telegram (bot token), Weixin ClawBot/iLink (QR login, reply-only), QQ (official Bot AppID/AppSecret, passive replies, recall) and iMessage through either a BlueBubbles server or the local `imsg` CLI on a signed-in Mac. Channels accept a platform-declared `credentials` map and never return it. Owner-bound direct chats receive text and supported media. Telegram, QQ and local `imsg` fetch inbound images/files; the gateway bounds each item, sniffs images and inline text, and passes only base64 model attachments, never platform paths. QQ rich media uses the official upload then `msg_type:7`, and recall uses the official C2C/group `DELETE` endpoint. Weixin remains text-only and reports that truthfully. Outbound `/v1/im/send` accepts bounded base64 media and never a caller filesystem path. An owner binding pins the platform sender id; another sender, a group, or a guest binding is recorded but never reaches the model. While the main Session is busy, an owner message is queued, gets a notice after 5s, times out after 10m, and joins a streaming turn as a `followUp`; media waits for a fresh turn because follow-up APIs are text-only. Optional QR/link/code login returns its challenge only once and never persists it. Capabilities gate proactive sends, recall, and media. Accounts, bindings, identity-tagged cursors, a 7-day dedupe table, and the accepted inbound queue are durable in owner-only `im.json`; credentials live in `im-secrets.json`. `GET /v1/health` advertises `im` only when a channel is configured. Writes are refused while quiesced. |
| Quiet hours                 | `GET/PUT /v1/push/quiet-hours`                                                                                                                                                                                                                                                                                                                                                      | A daily window (`{quietHours: {start: "23:00", end: "07:00", timeZone?}}`, `null` is off) in which Core holds its pushes and sends them when it ends. It only delays the interruption: the approval is already waiting in the list. Held pushes are kept on disk (at most 10, newest kept) and survive a restart. `400 invalid_quiet_hours` for bad input; `PUT` is refused while quiesced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Provider OAuth renewal      | `POST /v1/provider/{providerId}/oauth/authorize`                                                                                                                                                                                                                                                                                                                                    | Optional `{ "force": true }` starts a fresh login even while old credentials remain connected. Provider inventory reports `oauthPending` separately from `authStatus` so clients can wait for the new flow without mistaking old credentials for completion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| OAuth MCP gateway           | `POST /v1/oauth/pairing-code`; `/.well-known/oauth-protected-resource[/mcp]`; `/.well-known/oauth-authorization-server`; `/oauth/*`                                                                                                                                                                                                                                                 | Present only when `THEBE_OAUTH_ISSUER` is configured. The App's full-access token issues a one-time, five-minute-by-default pairing code; a scoped `/mcp` token gets `403 token_scope`. The authorization page requires that code and lets the person narrow requested broad or pre-registered `mcp:tool:` / `mcp:service:` target scopes. Authorization Code + PKCE, exact redirect matching, Resource Indicators, and a rotating JWT access token are enabled; `/mcp` without a token returns RFC 9728 `resource_metadata`. Access tokens live 15 minutes, `offline_access` with `prompt=consent` yields a 30-day rotating refresh token/grant, and revocation invalidates the next request immediately. Discovery advertises the broad scopes; a target scope must be in the client registration and authorization request. Discovery, metadata, and protocol endpoints are public on the gateway listener; `/v1`, `/openapi.json`, and `/docs` remain `404` there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| OAuth connections           | `GET /v1/oauth/connections`, `DELETE /v1/oauth/connections/{grantId}`                                                                                                                                                                                                                                                                                                               | Present only when OAuth is configured. The App's full-access token lists connector grants with client metadata, scopes, lifetime, and refresh-token presence, or revokes one grant with its access tokens, refresh tokens, and unredeemed authorization codes. A revoked connector must authorize again. Scoped `/mcp` tokens get `403 token_scope`; these management routes are unavailable on the internet-facing MCP listener. The local TUI exposes listing and revocation through `/connections` (alias `/grants`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

OpenAPI named schemas (not generic objects) for the new product types: `HomelabCapability`, `CapabilityInvokeResult`, `CapabilityRun`, `CapabilityRunList`, `DiagnosisResult`, `ActivityItem`, `ActivityDiagnosisItem`, `ActivityRunItem`, `ActivityWorkerItem`, `ActivityBackgroundTaskItem`, `ActivityList`, `ProductGoal`, `ProductGoalRun`, `GoalWatchdog`, `Ticket`, `TicketTask`, `TicketDelegation`, `TicketDelegateRequest`, `TicketReplyRequest`, `TicketNoteRequest`, `ProductWorker`, `ProductBackgroundTask`, `ProductBackgroundTaskResource`, `PendingPermission`, `PermissionResolution`, `Skill`, `McpServer`, `McpTool`, `EnabledResource`, `AgentArtifact`, `ArtifactList`, `ArtifactContent`, `PermissionModeSettings`, `AgentSettings`, `AgentSettingsPatch`, `StorageBackend`, `StorageSettings`, `StorageSettingsWrite`, `StorageTestRequest`, `StorageTestResult`, `AuditRecord`, `AuditList`, `BackgroundUsageTokens`, `BackgroundBudgetSummary`, `BackgroundBudgetUpdate`, `BackgroundBudgetSuggestionDecision`, `Health`, `SourceHealth`, `PushOutboxStatus`, `NotificationCategory`, `NotificationPriority`, `NotificationTarget`, `NotificationSettings`, `NotificationSettingsInput`, `NotificationStatus`, `NotificationTestRequest`, `NotificationTestResult`, `NotificationSendRequest`, `NotificationSendResult`, `ImChat`, `ImCapabilities`, `ImPlatformInfo`, `ImPlatformList`, `ImChannel`, `ImChannels`, `ImChannelResult`, `ImAddChannelRequest`, `ImBinding`, `ImBindingResult`, `ImBindRequest`, `ImLoginStartRequest`, `ImLoginCodeRequest`, `ImLogin`, `ImLoginResult`, `ImStatus`, `ImConversationList`, `ImSendRequest`, `ImSendResult`, `ImRecallRequest`, `ImRecallResult`, `OAuthPairingCode`, `OAuthConnection`, `OAuthConnectionList`, `DeviceRegistration`, `DeviceRegistrationList`, `DeviceRegistrationRequest`.

Core masks complete credential values in JSON tool results, tool details,
approval and audit summaries, and newly saved Artifacts. A masked number,
boolean, object, array or null becomes the string `***REDACTED***`. This includes
`mfa_code`, `mfaCode` and `otp` in tool arguments. The approved, pending App
request retains the original arguments until completion or expiry. Fields
such as `bypass` and `idempotencyKey` retain their values. Credential patterns
in text, including 40-digit hexadecimal strings, are still masked in logs,
errors and external MCP results, including values under `id` and `hash`.
Core masks the full value of Authorization, Proxy-Authorization, Cookie and
Set-Cookie header lines, including padded tokens and multiple cookies.
Tool progress events omit partial output that could expose a fragment of a
credential. Core masks complete tool results and errors in session events and history.
Pi exports use a simplified HTML transcript when a tool entry requires masking.
Core does not rewrite existing files or control the upstream harness's own storage.

`GET /v1/notifications/history` filters on `transport` (`app` or `channel`),
`targetId` and `eventId` before applying `offset` and `limit` (1 to 100).
If the response includes `nextOffset`, pass it as `offset` to read the next
page. Results are newest first and can change as retries complete.
Use a queued event ID to
follow its outcome. A queued record can have `nextAttemptAt` and a stable
`reason` such as `delivery_paused`. A lost response remains `unknown`
until acceptance is confirmed. `accepted` records provider acknowledgement.
Check the intended device or inbox for actual receipt.

For App push, use the device's `relayDeviceId` as `targetId`. A device
query includes held broadcasts for its current subscriptions. The actual
recipient list is determined at release. Each event can include `attempts`
with up to 20 recent results, oldest first. Each has `at`, `status` and
optional `reason` and `nextAttemptAt`. An event can remain `unknown` even
if the latest attempt failed. Older records can lack the attempt list.
`GET /v1/push/devices` summarizes retained results in each device's
`delivery.latestTest`, `delivery.latestAlert` and `delivery.lastFailure`.
The last failure excludes scheduled retries. Pending revocations can include
`revocationCheck.lastAt` and `revocationCheck.nextAt`. Core checks pending
revocations again at startup.

`GET /v1/push/devices/{registrationId}/history-export` downloads a
single-device snapshot as `push-history.json` with `Cache-Control: no-store`.
Use the full `registrationId` returned by `GET /v1/push/devices`. The JSON
object contains `version` (1), `exportedAt` (UTC) and `items` (newest first).
Each item has `kind` (`test` or `alert`), `at`, `status` and optional `reason`,
`nextAttemptAt` and `attempts`. Attempts use the same time, status and
reason fields, oldest first. Core includes only known reason codes and
omits identifiers, tokens, message bodies and provider error text.

The export covers the full retained history in one read. A paired device
with no records returns an empty `items` array. A missing or unpaired
registration returns `404`. Unavailable history or unreadable storage
returns `503`. Older skipped broadcasts with the placeholder target
`quiet` cannot be attributed to a device with that Relay ID. Core leaves
those ambiguous records in the unfiltered history only.

When updating `/v1/notifications/settings`, clients may send
`settings.expectedUpdatedAt` equal to the last `settings.updatedAt`.
A stale write returns `409 notification_settings_changed`. Reload before
editing again. A change of endpoint requires fresh or cleared credentials.
`POST /v1/notifications/test` sends immediately, even to disabled targets.
The result includes `eventId` and `recorded`. If recording fails, check
the destination before trying again. The message contains the final eight
characters of the event ID. `GET /v1/notifications/status` includes
`targets[].latestTest` for the current destination when available.

In notification settings, each target accepts an optional `reports` array
with distinct values `daily` and `weekly`. Only enabled subscribers allowing
normal-priority completion notices receive the previous period's aggregate
at server-local midnight daily or on Mondays. Use an empty array to unsubscribe.
Quiet hours and rate limits apply. See [report delivery](adr/0010-operations-reports.md).

To opt in to receipt tracking, set `trackReceipt: true` on the test and
send the same-origin HTTPS or loopback Origin. Authorized receivers post
`{kind, proof}` to `POST /v1/notifications/test/receipt` within 15 minutes.
Kinds `received` and `clicked` record separate timestamps, independent of
manual confirmation. See [receiver setup](adr/0012-notification-receipts.md).

After matching the reference, send `targetId` and `eventId` to
`POST /v1/notifications/test/confirm`. Only retained tests with an
`accepted` or `unknown` outcome for that destination qualify. Repeated
confirmation returns the original `confirmedAt` without resending or
changing the provider outcome. An ineligible test returns 409. A storage
failure returns 503. Core retains up to 1,000 finished channel records
for up to 30 days.

For queued channel deliveries in local backoff, send the row's `retryId`
to `POST /v1/notifications/retry`. A 202 response means the entry is due
in its usual queue. A stale ID returns 409. Entries waiting for a provider
delay or quiet hours have no manual retry ID.

`GET /v1/notifications/history-export` downloads `notification-history.json`.
Pass one optional `targetId` to filter the full retained snapshot. The
response includes `version` (1), `exportedAt` and `items`. Each item has
`kind`, `at`, `status` and optional `channel`, `reason`, `nextAttemptAt`
and `confirmedAt`. Core omits IDs, addresses, messages and raw errors.

Inspect `push.storage` in `GET /v1/health` for `state`, `unsavedChanges`
and any storage failure reason. Pending writes retry with backoff. Quiet
hours can add `push.quiet` with `held`, `overflow`, `releaseAt`,
`expiresBeforeRelease` and `storageError`. Held counts represent events
before fan-out. At release, Core checks the current subscriptions and event
eligibility. A record with `quiet_overflow` was evicted before release.

Before sending an Activity approval push, Core checks that the approval is still
pending and less than 30 minutes old. This check also runs for retries after
restart and notices released by quiet hours. `GET /v1/health` includes skipped
notices in `push.dropped` and reports the most recent reason in `push.lastDrop`.
The age limit applies to the push notice. The Activity endpoints continue to
show pending approvals and completed receipts according to their own lifecycle.

When the relay returns `429` with `code: "push_quota_exceeded"`, Core drops the
notice immediately and the approval remains pending in Activity. `GET /v1/health`
includes `push.quotaResetsAt` as an ISO 8601 UTC timestamp derived from the relay's
`Retry-After` in seconds. The reset time survives a Core restart and is shown
until it passes. A `429` with `code: "push_test_rate_limited"` defers a
device test for the `Retry-After` interval (1 to 60 seconds, default 60).
It does not consume a transient failure or set the daily reset time.
Other `429` responses follow the normal retry schedule.

With `THEBE_PUSH_RELAY_URL` set, `GET /v1/push/identity` returns the relay URL
and Core's raw Ed25519 public key as unpadded base64url. It includes
`pairingRequired: true` when `THEBE_PUSH_RELAY_PAIRING=required`.
`invitationsAvailable: true` advertises QR invitations with an HTTPS relay.
With required pairing, Core checks the Relay's `GET /v1/capabilities` and
reports `relayStatus` as `extended`, `approval_only` (including HTTP 404)
or `unknown`. Check individual flags for partial support. Discovery is
independent of approval delivery. Device tests and opt-in writes recheck
support and return `503` before queueing or changing settings if unconfirmed.

- `testPushAvailable` enables `POST /v1/push/devices/{id}/test`. HTTP `202`
  returns a queued event `id`. Match it against `eventId` on the `app`
  transport in `GET /v1/notifications/history`. The official Relay returns
  success after APNs acceptance. Device receipt still requires a device check.
- `ticketAlertsAvailable` enables per-device opt-in through
  `PATCH /v1/push/devices/{id}` with `{"ticketAlerts":true}`. Set it to
  `false` to unsubscribe even while the Relay is unavailable.
- `coreRevocationAvailable` enables remote synchronization.
  `DELETE /v1/push/devices/{id}` stops local delivery immediately.
  HTTP `202` with `revocation: "pending"` persists until Relay confirms with
  HTTP `204`. Repeated deletes after confirmation return `200`.
  Revoke App access separately.

With required pairing, `POST /v1/push/pairing-proof` requires an authenticated
full-access Core token and accepts `{challenge}` with exactly 32 bytes encoded
as canonical unpadded base64url. It returns `{publicKey, signature}`, signing
the UTF-8 JSON array `["thebe-push-pairing-v1", publicKey, challenge]` with the
Core push key. The response uses `Cache-Control: no-store`. The relay issues,
expires, and consumes the challenge.

## Explicit non-ships (leftover)

These are **not** deferred accidentally. They are out of this slice:

- **Provider-native background tasks.** OpenList, Arcane and qBittorrent discovery/control are wired in `bootstrap.ts`. Each Activity read calls `provider.list()`, so Core recreation does not drop provider tasks. They do not use the capability-run `recovery` field. Terminal providers can supply their own output through the bounded `task_output` Artifact seam. Direct/background capability results remain `report` Artifacts. Operation receipts, Diagnosis runs, enabled-resource snapshots, Goal/Worker reports, Pi detached Bash discovery, and runtime-recreation recovery for Core-owned snapshots remain implemented. qBittorrent completion output and the additional task source close the two previously identified code gaps.
- **Goal identity rewrite** and `GET /v1/goals/{id}/runs`. The public Goal API is retired; a Goal is internal execution state behind a Ticket, not a second product object.
- **Replacing raw `/mcp`**. The product server enable/disable seam is now available; raw JSON-RPC remains an integration compatibility surface.
- **QR login and chat replies.** Concurrent polls for the same login share one check.
  After confirmation, GET `/v1/im/logins/{id}` and POST `/v1/im/logins/{id}/code`
  can replay the last five confirmations until the later of the QR deadline
  and two minutes after confirmation. This does not extend the QR challenge.
  Removal of the account, eviction or restart clears the receipt. An unknown
  login returns 404 `login_missing`. Correlate requests by login ID only. Only the
  initial response carries the QR payload. A missing login is not proof of failure.
  Refresh channels before scanning again. Sign-in does not grant chat access.
  Send a direct text, select the observed chat and bind it through the authenticated
  API. Later messages from that sender can reach the assistant. On WeChat, the
  native iLink adapter uses the incoming context token to reply. It needs no
  OpenClaw installation or gateway. Use only one poller per account. Bound
  private chats accept text and WeChat-provided voice transcripts. Quoted
  content and audio without a transcript do not start a turn. The channel
  test replies to a recent inbound message. If the reply window has closed,
  send another text first. A sent response requires a separate check on the phone.
  Check for `X-Thebe-IM-Test-Binding: 1` on GET `/v1/im/conversations` before
  offering multiple recipients. Legacy servers may ignore a target.
  POST `/v1/im/channels/{id}/test` accepts `{"bindingId":"…"}` for one direct
  owner of that account. Omit it only for a single owner. Multiple owners without
  a target return `binding_required`, an unknown binding returns `no_binding`.
  The result identifies the binding and delivery mode (`reply` or `proactive`).
- **IM real-account acceptance.** Telegram, QQ, local `imsg`, and media/recall test seams are implemented. Weixin remains truthfully text-only because its checked protocol surface has no stable media payload. Live account delivery is an operator check, not a substitute for the deterministic transport tests.
- **Chat-tool `/v1/approvals` collection.** Diagnose-restart Approval/Receipt stays on `GET /v1/activity`. Runtime tool confirmations are `/v1/permissions`. A separate `/v1/approvals` collection was rejected so it does not compete with Activity.
- Workers HTTP uses plural `/v1/subagents` (plan examples also allowed `/v1/subagent`).
- Session-scoped background-task HTTP is unchanged and is not a Worker product.
- Client-side Media/Emby/Immich connections. Core already has media read capabilities and adapters.

## Operations reports and model spend

`GET /v1/reports/operations?period=daily&offset=0` returns current and prior
totals, seven trend points and audit coverage. Choose `daily` or `weekly`
(Monday start, server-local time), and offset 0 through 52 periods back. The prior comparison
uses matching elapsed time. Counts include repeated observations. See
[ADR 0010](adr/0010-operations-reports.md).

`GET /v1/usage/tokens?days=7` includes provider totals, previous period,
model prices and monthly USD budget status. `PUT /v1/usage/cost-budget`
takes `monthlyUsd` (null disables alerts) and integer `warningPercent` from
1 through 99. `PUT /v1/usage/model-price` takes `providerId`, `modelId` and
`rates` with input, output, cacheRead and cacheWrite USD per million tokens.
Use null rates to remove an override. New estimates apply prospectively.
Missing prices remain visible. See [ADR 0011](adr/0011-usage-costs.md).

## Configured MCP tools

Server entries include `availability.state` and `availability.reason`. A successful
tool listing within 60 seconds with at least one enabled tool can indicate
`chat` (Code Mode) or `background` (other visible exposure). A missing, failed
or stale listing means `needs_connection`. Hidden, disabled or empty servers
are `unavailable`. Optional `discovery` includes `checkedAt` (Unix milliseconds),
`toolCount` and `state`. This describes discovery only. Confirm availability in
the active session and apply the usual approval checks on every invocation.

Skill listings and content responses expose the content hash and a
`sha256:<digest>` version when readable. The optional `sourceUrl` points to
upstream documentation. `clientSync.ios` is `preview` for project copies of
library-lookup, navidrome-recommend and photo-find, otherwise `unsupported`.
`releaseVerification: "unverified"` means the hash from this server is not
independent proof of origin. Preview changes before installation.

Read `GET /v1/extensions/mcp/tools` for original names. The machine check
returns elapsed milliseconds and available capability count. Use
`PATCH /v1/extensions/mcp/servers/{name}` with
`{"tool":"original.name","toolEnabled":false}` to disable one tool or
true to restore its original access rules. See [ADR 0009](adr/0009-mcp-health.md).

## MCP write approvals

External MCP defaults to read-only. Explicit `on` delegates approval to the client.
Set `THEBE_MCP_WRITES=approval` to hold external `/mcp` write calls until an
operator decides them. Tokens scoped to `/mcp` cannot access these routes.
Arguments are redacted in the operator view; an allow dispatches once. Pending
requests expire after ten minutes by default; set
`THEBE_MCP_APPROVAL_TTL_MS` to change that. A request interrupted during a Core
restart is reported as `unknown` and must be checked at the external service.

| HTTP                                  | Behavior                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /v1/mcp-approvals`               | Lists held writes, newest first, with redacted arguments and confirmation preview. |
| `GET /v1/mcp-approvals/{id}`          | Reads one held write and its outcome.                                              |
| `POST /v1/mcp-approvals/{id}/resolve` | `{"response":"allow"}` or `{"response":"deny"}`; a second decision returns `409`.  |

These routes require a full-access Core token. A token scoped to `/mcp` cannot
read or decide the queue.

## Batch write plans

An interactive work session can propose one asynchronous approval with
`write_plan_submit`. The model supplies a stable `idempotencyKey` and 1–20
steps, each with its own session-issued download reference. For example,

```json
{
  "idempotencyKey": "cleanup-1",
  "steps": [
    {
      "id": "stop",
      "action": "download_pause",
      "ref": "dl_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    },
    {
      "id": "remove",
      "action": "download_delete",
      "ref": "dl_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "deleteFiles": false,
      "dependsOn": ["stop"]
    }
  ]
}
```

Each target may appear once. Use real references from `download_list`.
Only `download_pause`, `download_resume` and queue-only `download_delete`
with explicit `deleteFiles:false` are supported. Unfinished aria2 tasks cannot
be removed in a plan because a stop hook can delete files. A queue read cannot verify
file removal. Container restarts and library scans retain their own workflows.
Read-only, unattended, Main Session, subagent and direct MCP invocations
cannot issue plans. The submission does a live dry run and returns
`{id,status:"pending",expiresAt}` immediately, without waiting for review.

Review requires an unscoped Core credential. For HTTP turns, use the same
credential that started the session prompt. Other credentials cannot list
or look up that plan. Plans from local Agent turns are visible to full-access
operators. Review in the App or use these operator endpoints.

| Request                             | Result                                                                                                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/write-plans`               | `{plans:[...]}` with previews and receipts, newest first.                                                                                                                                           |
| `GET /v1/write-plans/{id}`          | Current status, digest, expiry in Unix milliseconds, ordered steps and evidence.                                                                                                                    |
| `POST /v1/write-plans/{id}/preview` | Send `{"digest":"…","selected":["stop"]}`. A valid change immediately consumes the old digest, removes dependents of excluded steps, rechecks selected targets and returns a fresh pending preview. |
| `POST /v1/write-plans/{id}/resolve` | Send `{"digest":"…","response":"allow"}` or `"deny"`. The decision consumes the current preview once. Stale, concurrent and repeated decisions return 409.                                          |

Core persists each decision before dispatch. It rechecks permission, reference,
capability and live target, then verifies the result with an independent read.
Approved controls recheck the connection and expiry before each provider write.
A timeout stops later writes in the same control. qBittorrent can renew a session
for a read, but never retries an approved write. An unrecognized task state
cannot verify a change.
Only a verified step releases dependents. Unrelated steps can still run.
Each dispatched step records its idempotency key, timestamp and verification
evidence. Plan status can be `partial`, `failed` or `unknown`. A lost response
or interrupted write is unknown. Check the queue before taking further action.
After losing the HTTP response, read the plan again. Core never repeats the write.
The earliest reference expiry bounds review. Restart expires pending previews,
preserves finished receipts, marks interrupted dispatches unknown and skips
remaining work. The audit method `write_plan.resolve` links the plan ID and digest.

## Machine connection metadata

`GET /v1/machines/services` returns configured service identifiers and their
latest connection-check metadata without exposing credentials or raw service
errors. Thebe Web uses this for remote MCP connection checks. Broader
container, storage, and service workflows remain available through Core APIs
and are not presented as Web pages.

| HTTP                                    | Behavior                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /v1/machines/services`             | List configured connections, machine names and the latest check. No connector probes. |
| `PATCH /v1/machines/services/{id}`      | Assign a name with `{"machine":"Home NAS"}`. Send an empty string to clear it.        |
| `POST /v1/machines/services/{id}/check` | Check one configured service using its existing connection.                           |

## Service instance directory

`GET /v1/instances` requires a full-access Core token. It returns an `instances`
array for the active container connector, storage backends, media providers,
download engines, configured integrations, OpenAPI connections and MCP servers.
An empty array means no services are configured. Older Core versions return
`404` for this route. The existing machine and health responses are unchanged.

Each row has `instanceId`, `connectionRevision`, `serviceType`, `displayName`,
`machine` (nullable), `source` (`config`, `env` or `unknown`), `status`,
`checkedAt` (nullable ISO timestamp) and `capabilities` (Agent tool IDs).
Use the instance ID to distinguish repeated names and compare the opaque revision
before using a saved target. Neither value grants permission to execute a tool.
Service URLs, credentials, resource listings and raw probe errors are omitted.

Read-only checks run concurrently with a five-second response budget per
service. A failed check leaves the row visible as `offline`, `unauthorized` or
`error`. A successful check reports `online`. A disabled MCP server reports
`disabled`. A connection without an active check reports `unknown` with no
timestamp. HTTP-only integrations can have an empty capability list.

Core supports one native slot per download engine (`qbittorrent` and `aria2`).
After a connection edit, restart Core to activate its updated Agent adapter.
While the running adapter differs from the configured target, the directory
reports `unknown` with no download tools. Settings changes rotate the relevant
`downloadGenerations` entry in `config.json` so restoring a previous credential
cannot revalidate old references.

### Selected download in a prompt

An active download instance that supports a targeted read advertises
`promptContexts: ["download"]` alongside its `download_status` capability.
Clients should verify the saved binding, online status, exact instance and revision
again before sending. Older directories can lack this marker.

`POST /v1/main-session/messages` and `POST /v1/session/{id}/prompt` accept
the following optional context in ordinary prompt mode.

```json
{
  "text": "Why has this download stopped?",
  "context": {
    "download": {
      "instanceId": "ins_example",
      "connectionRevision": "rev_example",
      "engine": "aria2",
      "nativeId": "0123456789abcdef",
      "errorCode": "13"
    }
  }
}
```

The native ID is a 16-digit hexadecimal aria2 gid or a 40- or 64-digit hexadecimal
qBittorrent hash. The optional App code is `no_progress`, `error`, qBittorrent
`missing_files` or one to three decimal digits for aria2. Omit the entire context
when the person removes it. Unknown fields and queued modes fail with `400`.

Core checks the active connection and status capability before and after one
targeted read. An absent task, unavailable provider or changed connection returns
`409 download_unconfirmed` before a model turn. The runtime receives the user text,
a short-lived Session reference, bounded status facts and any selected App code.
An exact aria2 connection refusal on the current failed task adds the fixed
category `failure: connection_refused`. The generic code 1 alone cannot do this.
The handoff excludes raw identifiers, names, paths, provider errors and credentials.
It preserves the main Session's restricted tools and grants no write permission.

Keep the owner-only `instance-identity.key` with Core's configuration backups.
Core creates it in the configuration directory on first use. Losing the key
changes all instance IDs and requires clients to bind again.

If Pi reports that its output was truncated, the prompt fails with HTTP 502
and `code: "model_output_limit"`. The client should explain the output limit
and let the person change the model settings. Replaying the last stored answer
can present an earlier turn as the current reply.

### One-turn device diagnostics

In ordinary prompt mode, the App can attach an explicitly reviewed device probe
on either prompt route above. It can accompany a download of the same service
type or stand alone. The service type describes the App selection and cannot
resolve a Core instance or authorize any action.

```json
{
  "text": "Why did playback fail?",
  "context": {
    "diagnostics": {
      "service": "jellyfin",
      "networkMode": "remote",
      "reachability": "reachable",
      "httpStatus": 503,
      "rttMs": 152,
      "playerError": -13
    }
  }
}
```

The service is an App service type from the OpenAPI enum. Network mode is
`local`, `remote`, or `remoteUsingLocal` when no remote address is set.
An optional `playerError` is a recent libmpv code (−100 to −1) for the same
Emby or Jellyfin connection. A reachable result requires a 100–599 HTTP status
and 0–3000 ms for the App’s unauthenticated HEAD to the selected origin.
An unreachable result carries only a URL loading error code (`connectionError`
−1003, −1004, −1005, −1006, −1200 or −1202). Use `unknown` with no measurements
when still pending or inconclusive, optionally with −1001 for timeout or −1009
for offline. Omit `diagnostics` entirely when declined. Extra fields, invalid
combinations or a mismatched download engine fail with 400 before a turn.

Core labels these facts as App reports in the runtime transcript. An HTTP
response establishes that an endpoint answered. A 5xx warrants an independent
read of the service or proxy. A connection failure points first to the client
route. Neither outcome establishes NAS health or justifies a restart.

## Read-only inspections

Core conversations use `container_list` and `download_list` with `{"view":"summary"}` for inspections.
Core counts normal rows and shows the exceptions first, before applying the model output budget.
Use `{"view":"full"}` to page through normal rows too. Internal Agent sessions
default to summary for unqualified lists. The main Session's direct inspection
tools also default to summary. Older HTTP clients using ordinary sessions without
listing card support keep the legacy list format. An explicit download limit without
a view or filter still requests the bounded list in internal sessions.
Repeated container IDs or repeated download IDs within an engine fail inspection,
so they cannot satisfy a recipe's minimum coverage.
Direct `/v1/downloads` and acquisition jobs keep their existing limits and native IDs.

App checks can request `GET /v1/homelab/containers?view=inspection` or
`GET /v1/downloads?view=inspection` under the same product authorization.
These reads run without a model, agent session or write. Container inspection
requires a verified inventory and returns only name, state and optional health.
Download inspection returns name, engine and phase, using the agent's inspection
window in place of the ordinary list limit. It covers the matching qBittorrent
queue and aria2 active plus up to 100 waiting and 100 recently stopped records.
Successful inspections include `inspection: true`. An older server may ignore
the parameter, so clients must label results without that marker as limited.
An unavailable download source appears by engine name in `unreachable`.
Failure of the entire inspection returns HTTP 502. An unconfigured download
service still returns `configured: false`.

For native checks, append `&format=summary` to `view=inspection` on either
route. The compact response replaces the row array. A client must accept
the original inspection response when an older server ignores the format.
The default list and agent tool contracts stay unchanged.

- Container `summary` counts `total`, `stopped` (exited or dead), running
  `unhealthy`, running `unknown` (no health result), running `starting` and
  `other` (paused, restarting or created). A stopped container's last health
  result does not count toward running health. The three arrays `stoppedNames`,
  `unhealthyNames` and `otherNames` each contain up to three examples.
- Downloads use an unfiltered inspection. `summaries` has one record per
  successfully checked engine, including an empty queue. Each carries
  `engine`, `total`, `failed`, `paused`, `downloading`, `queued`, `completed`,
  `cancelled`, `noProgress` and
  at most three examples in each of `failedNames`, `pausedNames` and
  `noProgressNames`. The no-progress badge can overlap a phase. Failed
  engines appear only in `unreachable`. `windows` describes the aria2
  bounds and, when known, the actual number of RPC rows observed.
  A failed inspection returns no invented counts. The completed count excludes
  cancelled tasks. aria2 metadata records are skipped after handoff.

`GET /v1/homelab/inspection?scope=dns` returns `checks` for configured Pi-hole
and AdGuard Home providers. Each record includes `service` and either
`enabled` or `unavailable: true`. A switch cannot confirm DNS resolution.
The same route accepts `scope=beszel` for the first 100 hosts by update time
and `scope=proxmox` for QEMU and LXC guests excluding templates. These checks
return `total`, `active`, `inactive`, `other`, `limited` and up to three inactive
names in `examples`. Beszel counts up and down. Proxmox counts running and
stopped. An unknown state counts as other. A missing provider produces no
record. An unreachable provider returns `unavailable: true` without counts.
Scope `disks` returns Beszel host names and reported disk percentages.
Offline hosts and missing samples have a null percentage. Scope `media`
reads the visible libraries and recent additions for each configured Emby
or Jellyfin account independently. Each result contains `service`, the count
`libraries` and up to five titles in `recent`. A failed field is null. An empty
list means the service returned no recent titles. Only the requested scope
is read. Other scope values return HTTP 400.

`GET /v1/files/inspection?scope=files` summarizes the first 100 entries at
each configured storage root. It excludes the internal outputs directory
and does not read file bodies or descend into folders. Each record reports
file and folder counts, known bytes, unknown sizes, the three largest known
files and whether the page is limited. Scope `space` returns the mounted
filesystem's total and available bytes per local root. Remote providers
without capacity data return `unavailable: true`. Roots can share a volume.
Neither response contains absolute paths or credentials. `issues` counts
storage configuration problems. These reads do not create Agent sessions.
Each file root and media read has an eight-second response budget.

| Tool             | Exceptions                                         | Useful filters                                                                        | Follow-up                                        |
| ---------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `container_list` | Unhealthy, starting, missing health or non-running | `anomalies`, `unhealthy`, `missing_health`, `non_running`, specific state or health   | Pass `id` to `container_inspect`                 |
| `download_list`  | Error phase or `no_progress` badge                 | `anomalies`, `errored`, `no_progress`, `downloading`, `paused`, `completed`, `queued` | Pass the same-session `ref` to `download_status` |

Use `filter` to select matching rows. An explicit state or health filter defaults to the full view.
The `anomalies` filter defaults to the summary. `coverage.checked` counts observed rows before the
state filter. `total`, `normal` and `anomalies` count the matches. `page.total` counts rows in
the requested view. `page.offset` starts at zero and `page.count` gives the actual number returned.
The default `limit` is 30, with a maximum of 100. If `page.hasMore` is true, pass
`page.nextOffset` as `offset` with the same view and filters. Rows are ordered by exception
priority and stable identity. Restart at zero if the inventory changes.

Within one prompt, repeating an equivalent inspection page can reuse its result, including
download references, without publishing a second listing card. Each call still passes the
permission checks. Changing the source, connection revision, view, filter or page requires
a separate read. Pass `refresh: true` for a live recheck. A new prompt, permission change,
failed or partial read, or intervening action invalidates reuse. Approval verification always
reads the target independently.

The result echoes an explicit `filter`. Container `counts` cover all matching rows
before pagination. State totals distinguish `running`, `paused`, `exited`, `dead`,
`created` and `restarting`. `nonRunning` sums the last five. `healthy` requires a
running container with positive health evidence. `missing` includes stopped containers
without a health result. `missingWhileRunning` counts only the running subset.
Missing health has an unknown cause. An unreachable source returns an error without
counts. An empty exceptions page can describe a nonempty, healthy inventory.
Download `counts` and each `byEngine` entry cover matching rows before pagination.
The phases `queued`, `downloading`, `paused`, `error` and `completed` are exclusive.
The `noProgress` badge count can overlap any phase. An unreachable engine has
no entry. A reachable engine with zero matches has zero counts.
A paused task can count as normal while making no progress. An aria2 task without a filename
has an empty name in the model result and listing card. Use its `ref` for details.

`coverage.flags` can combine several facts.

- `checked_empty` confirms zero matching rows across an exhaustive read.
- `partial_offline` names failed sources in `unreachable`. If all engines fail, the tool returns an error.
- `window_limited` describes bounds in `coverage.windows`. aria2 checks active tasks, the first 100
  waiting and the most recent 100 stopped tasks. The numeric `waiting` and `recentStopped`
  fields are limits. The native adapter reports actual RPC row counts in the window's
  `observed.active`, `observed.waiting` and `observed.recentStopped` before filtering.
  Missing observations mean the count is unknown. An empty page cannot establish a clean history.
- `truncated_paginated` indicates that more matching rows remain in this view.

### Deterministic inspections

`GET /v1/schedules` keeps its existing list of session schedules.
`GET /v1/schedules?kind=recipe` returns only read-only inspection schedules.
Both kinds share a 200-plan limit, cadence and management routes.
Editing a recipe with a future start keeps its first scheduled occurrence,
including for one-shot inspections.
Select one native target from `GET /v1/instances` that advertises `container_list`,
`download_list` or local `storage_space`. Copy its exact `instanceId` and `connectionRevision`
into a `POST /v1/schedules` body, replacing the placeholders below.

```json
{
  "kind": "recipe",
  "title": "Check NAS containers",
  "startAt": "2026-12-19T08:00:00+08:00",
  "intervalMinutes": 5,
  "recipe": {
    "instanceId": "<instanceId>",
    "connectionRevision": "<connectionRevision>",
    "capability": "container_list",
    "contract": "inspection.v1",
    "assertion": "no_anomalies",
    "minimumChecked": 1
  }
}
```

Core rejects prompts, models, extra
fields and credentials. For a download engine, set `capability` to
`download_list` and use that engine's binding. Omit `minimumChecked` if an
empty list is expected. A stale or incompatible binding returns
`409 recipe_binding_changed` on create or edit. After changing connection
settings, restart Core if required, refresh the directory and use
`PUT /v1/schedules/{id}` with the updated body. A schedule's kind is fixed.

For a local storage instance, replace the capability with `storage_space`.
Replace `minimumChecked` with `"alertBelowPercent": 10`,
`"recoverAtPercent": 15` and `"consecutiveChecks": 2`. All three are required.
The first threshold must be positive and below the second, which can be at
most 100. Choose 1 to 100 consecutive readings. A first low reading in this
example is `watching`. A second opens an incident. Each volume that triggered
an alert must reach at least 15% free. A different volume at 12% that never
triggered an alert does not block recovery. Changing thresholds on the same
binding resets consecutive readings and preserves active alerts. A zero
free count is a valid low sample.

`lastInspection.volumes` reports total and available bytes, available percentage
and consecutive low readings. Within a plan, roots with the same OS device
number count once. Coverage is limited to filesystems visible to Core. The
device number can change across reboots or be reused. A changed device set
or missing root reports `mount_changed`. Check the mounts before recreating
the plan. Missing or invalid capacity reports `capacity_unknown`. Neither
outcome clears an incident. Recheck permissions on `unauthorized`.

The timer and `POST /v1/schedules/{id}/run` call the same inspection directly,
even when the background token budget is exhausted. Neither starts a session,
calls a model or spends tokens. Read `lastInspection` on the schedule and
`GET /v1/audit?method=schedule.inspect` for history. Each result records the
trigger, status, checked and abnormal counts, coverage flags and up to ten
findings with hashed resource identifiers. Raw names, task IDs, provider
messages and credentials stay out of the evidence.

| Status                    | Meaning                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `passed`                  | Complete coverage, no anomalies and the requested minimum count met.                                                                 |
| `anomaly`                 | Unhealthy, starting, non-running or missing-health containers, or errored or stalled downloads.                                      |
| `assertion_failed`        | A complete listing contained fewer items than `minimumChecked`.                                                                      |
| `window_limited`          | No anomaly in the aria2 window of active, first 100 waiting and latest 100 stopped tasks. Full-history assertions remain unverified. |
| `binding_changed`         | The target, revision or capability is unavailable. Refresh the binding.                                                              |
| `offline`, `unauthorized` | The read failed, exceeded 30 seconds or was denied. Check connectivity or access.                                                    |
| `contract_drift`          | The provider returned an incompatible inspection response.                                                                           |

An anomaly or failed assertion opens a Ticket and sends an attention notice
through configured owner channels. Read `GET /v1/tickets/{incident.ticketId}`
for the original trigger and evidence. Repeated failures share the same
incident across restarts. Only a complete `passed` check ends it. An aria2
`window_limited` check, an offline target or a denied read preserves the
association. A recovery appends `kind: recovered` with
`payload.recoveredTriggerId` to the original Ticket without closing it or
sending another alert. If saving the evidence fails, Core retries after a
minute. A later failure after recovery opens a new incident.
No worker starts automatically. While escalation is pending, Core retries the
same trigger after a minute without repeating the inspection.

For a new incident, Core waits up to three seconds total for read-only
diagnoses of up to three unhealthy or non-running containers. The optional
`diagnosis` describes the first finding with a resource fingerprint, a
code and `restartSuggested`. Up to two `additionalDiagnoses` can follow.
Previewing never creates an approval or restarts the container. A timeout
still allows the alert to proceed. Storage and download incidents use
`low_space`, `errored` or `no_progress` and never recommend a restart.

`GET /v1/schedules/{id}/incidents` returns up to 20 matching Ticket
summaries in `items`, newest first. Each includes `ticketId`, `openedAt`,
`kind`, `checked`, `anomalies`, `state` and any initial `diagnosis`.
An `active` incident remains open until a complete pass. A `recovered`
incident has a matching recovery input and `recoveredAt`. An older record
without matching evidence is `unverified`. Ordinary jobs return 404.

To request device approval, use
`POST /v1/schedules/{id}/incidents/{ticketId}/request-restart` or
`POST /v1/schedules/{id}/incidents/{ticketId}/request-start`. Send an empty
body for the primary diagnosis or `{"resource":"<32 hex digits>"}` for an
opening fingerprint. No other fields are accepted. Starts require an exited
container. Each qualifying resource gets one independent decision. Core
rechecks the binding, state and diagnosis before requesting and executing.
A stale incident or conflicting request returns 409. Unavailable checks
return 503. Repeats return the retained decision.

History exposes the primary decision as `restart`, other decisions as
`additionalRepairs[]` with a resource fingerprint. Starts include
`operation: "start"`. Optional `hypothesis` gives a possible cause, number of
supporting resources and, when applicable, a nearby low-space ticket ID.
Use the Activity record's action ID (`container_start` or `container_restart`),
resource and diagnosis run ID on the existing device action route.
An interrupted write may return `action.outcomeUncertain` with a failed
receipt. History shows `unknown`. Verify actual state before further action.
Successful writes trigger one inspection. Only a full pass confirms recovery
and withdraws pending requests. See [ADR 0013](adr/0013-inspection-repair-scope.md).

Two consecutive contract failures quarantine the recipe, clear the next run
and open a maintenance Ticket. Transport failures and denied reads reset the
drift count. While quarantined, running or enabling returns HTTP 409. After
repairing the adapter or service, submit the validated recipe again with
`PUT /v1/schedules/{id}`, run a manual inspection, then `PATCH` it with
`{"enabled":true}` to resume.

Before rolling back to the published 0.2.0, pause capacity plans. Keep
`schedules/capacity-schedules.json` with the store backup. Older binaries
ignore this file and keep reading ordinary and other inspection schedules.
After upgrading again, check the bindings, run once and resume. A storage
inspection cannot be converted into a container or download inspection in place.

Older clients can keep using the default schedule list. Before downgrading
Core to a version that only understands session schedules, export your recipe
inputs and delete those recipes or restore the matching pre-upgrade store.

### Native listing cards

Send `X-Thebe-Listing-Cards: 1` on a Main Session message, session prompt or
`/v1/messages` request to enable cards for that turn. Direct inspections use
their own call ID. Expert inspections use the parent `subagent_ask` call ID.
The default model result counts normal containers and downloads and includes
exceptions and their references. Files report counts for the observed directory
page. Use `view: full` only when the model needs individual rows or paths.
Older clients retain plain lists in ordinary sessions.

The session log SSE stream sends a `listing` event before the matching
`tool_end`. Both replay together at the same cursor. The payload includes
`sessionId`, `toolCallId`, `toolName`, `snapshotId`, `expiresAt` (Unix milliseconds),
`total`, `coverage`, optional `unreachable`, `offset`, optional `nextOffset` and up
to ten rows. See `src/agent/capabilities/contracts/listing-results.json` for columns and an example.
Only the last 64 snapshots are retained in memory, each for five minutes
and at most 500 rows. A limited provider page or snapshot sets `window_limited`.

JSON prompt replies and paged session tool messages carry `listings` references
for recovery. Read `GET /v1/session/{id}/listings/{snapshotId}?offset=0` with
session access to restore the first page. Pass the returned `nextOffset` to
continue. The route reads only the stored projection. A missing, evicted or
cross-session snapshot returns 404. Expiration returns 410 `listing_expired`.
Never resubmit a prompt or tool call to recover a missing card.

## Composable service APIs (2026-10-07)

The execution primitives are `service_discover`, `service_read` and
`service_write`, alongside Core's `bash`, `read`, `edit`, `write` and dynamic
MCP tools. There is no compiled service operation catalog or fixed workflow.
New services require connection configuration, and new operations come from the
service's schema rather than new tool implementation code.

Set `THEBE_SERVICE_APIS` to a JSON array:

```json
[
  {
    "id": "any-service",
    "baseURL": "http://service:8080",
    "openapiPath": "/openapi.json",
    "headersEnv": { "X-API-Key": "SERVICE_API_KEY" },
    "readOperations": ["GET /jobs/{id}"]
  }
]
```

`baseURL` is the API request root (including a reverse-proxy or API prefix).
`openapiPath` is appended to that root. Omit it to probe `/openapi.json`,
`/swagger.json`, `/api/openapi.json`, and `/swagger/v1/swagger.json`. JSON OpenAPI
3.x and Swagger 2.0 are supported. `headersEnv` maps HTTP header names to existing
environment variables; for Bearer authentication the variable's value includes
the `Bearer ` prefix. Credentials stay in the adapter. Existing
`THEBE_OPENLIST_BASE_URL` / `THEBE_OPENLIST_TOKEN` and CloudSaver equivalents remain
connection shortcuts; explicit generic entries override same-named shortcuts. The
preferred OpenList and file-backend configuration is the `storage` section managed by
`thebe storage` and `GET/PUT /v1/settings/storage`; the OpenList environment variables
are a fallback only until that section exists.
A client's own service connections are independent and are not automatically copied to Core.

Configured service API tools also appear in the capability/MCP tool inventory,
with read versus confirmation permissions. Skill/resource enable, update and
remove refresh idle conversations immediately; busy conversations pick up the
new resources before their next prompt. MCP server toggles use the same reload
boundary. No new conversation is required.

The public `/mcp` catalog and a chat session have different audiences. Check
`tools/list` with the caller's token for the public inventory. Configuring the
built-in download providers makes `download_list` available to a regular
tool-enabled Core chat without adding it to the public catalog.

Pi supports `tool_search`, direct tools and `codemode`. Tool exposure depends on
the configured server. Write approvals still apply after discovery.

For programmatic tool calling (PTC), inspect `GET /v1/plugins` and change
one setting at a time. Send `{"enabled":true}` or `{"enabled":false}` to
`PATCH /v1/plugins/builtin/nas-codemode`. The separate route
`PATCH /v1/plugins/codemode-mode` accepts `{"mode":"on"}` or
`{"mode":"only"}`. Read the settings back and open a fresh Pi session with
MCP or custom tools. Confirm actual use in the session trace. These settings
do not add a public `/mcp` tool or grant permission to call an underlying tool.

Permission preflight applies remembered decisions and the current permission
mode before emitting approval events. Full-access and remembered approvals do
not produce transient approval cards; explicit denials, read-only restrictions
and critical command policy still win. Ask mode continues to request approval
for commands that have not been approved. To approve Bash for the conversation,
use the tool-scoped remembered decision rather than approving each command.

Discovery searches live operation IDs, paths, descriptions and tags using `query`,
pages with `offset`/`limit`, and loads parameters, request bodies and response
schemas with `operation_id`. Internal JSON `$ref` references are resolved with
cycle/depth/expansion bounds. `refresh:true` reloads a changed schema immediately;
otherwise the cache lasts five minutes. Each service reports its own discovery
failure, so an unavailable service does not hide other connections. API descriptions
are untrusted data; schema server URLs do not override the operator's base URL.

Approved requests support arbitrary relative paths and JSON/text/form bodies
(`body`, `content_type`). A missing OpenAPI does not disable approved requests:
the agent can inspect vendor docs or code with Core coding/MCP tools, generate
a script, and execute it through the existing runtime. It must not invent request
schemas, execution results or task completion. API calls are not limited to a
particular service name, `/api` prefix, or named runbook.

Sensitive response values become opaque references. `privateValueReferences`
contains JSON pointers and reference IDs; later request bodies can reuse them as
`{"$thebeValueRef":"reference"}`. The adapter substitutes the private value just
before sending, binds it to the same connection, caps retained references and
expires them after ten minutes. This supports chained authentication/transfer
operations without bespoke token-handling code for each vendor.

New operations require runtime approval unless trusted operator `readOperations`
marks their operation ID or `METHOD /path/template` read-only. Remote schema
annotations cannot grant approval. Arbitrary hosts, traversal and redirects are
blocked. Direct HTTP/MCP `invokeTool` writes are rejected; use an agent session
and its pending permission flow. Remembered write approvals default to the exact
arguments. Core permission modes are `plan`, `manual`, `auto`, `acceptEdits`, and `bypassPermissions`.

### How to tell the two approval objects apart

| Object                      | HTTP                                                                 | Origin                                                                         |
| --------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Activity Approval / Receipt | `GET /v1/activity`, `POST /v1/action`, `POST /v1/activity/{id}/deny` | Diagnose-restart; one id mutates Approval → Receipt                            |
| Runtime pending permission  | `GET /v1/permissions`, session permission resolve                    | In-prompt tool confirmation (`bash` / `write` / `edit`, …); redacted args; TTL |

For `POST /v1/action`, send one stable `idempotencyKey` per restart decision.
Concurrent retries for the same container and key share one operation on a
Core instance. A retry after completion returns the recorded receipt, including
a failed or rejected result. Use a new key for a separately approved restart.
If Core stopped before saving a receipt, check the container before retrying.

`GET /v1/approval-events` uses Core's existing HTTP token gate and opens a
bounded SSE connection for Activity approvals. It emits one `approval` event
per pending item, with only `{"id":"<activity-id>"}` as data. The connection
sends every current pending ID when it opens, then newly pending IDs. Initial
IDs are pull-drained without the live queue limit. Core allows 32 concurrent
streams and holds at most 128 queued live IDs while waiting for the client to
read; Core closes the stream if output remains unread for at least one
15-second heartbeat interval. Core checks for new IDs once per second.
Reconnecting sends a fresh pending snapshot.
Fetch details through the existing
`GET /v1/activity/{id}` route. Runtime pending permissions are not included.

## Main Session

### Standalone lyric and subtitle translation

GET `/v1/main-session/translation` returns `target` with `providerId`, `modelId`
and the configured endpoint `origin`, or null when no supported model is
selected. Show that destination before sending private text. After consent,
POST those three fields to the same path with `consent: true`, a language tag
such as `zh-Hans` in `language`, and `lines` in display order. Send only text.
Keep timing and track data on the device. Limit batches to 80 lines, 2,000
UTF-16 units per line and 12,000 overall. A changed target returns 409 and
requires a new check. A timeout or invalid result does not switch models.

The response contains one translated string per input in `lines`. No chat
transcript, tools or saved facts are used. Core records provider-reported usage
in the model totals, including billed incomplete answers when available. Do
not also charge it to local usage.

### Conversation history

`GET /v1/main-session/messages` returns the latest 50 matching user and assistant
text messages in chronological order. Optional `q` matches text case-insensitively.
Set `conversation=thebe-chat-<32 lowercase hex digits>` to search within one
independent App thread. Check the response's `conversation` before displaying
results. Older servers may ignore the parameter and return main history instead.
IM threads and arbitrary session IDs are rejected. Keep the same conversation
and query for every page. Use the existing session metadata PATCH for pinning.
The history reader marks resident batch prompts and their assistant responses
with `background: true` before filtering or paging. Stored transcripts lack
author metadata, so the reader recognizes the batch structure. Web keeps
these rows collapsed and available for inspection, outside resend and export.
Live main-session runtime events from a noninteractive prompt also carry
`background: true` so Web can ignore them during a personal turn.
Pass the response's optional `before` cursor with the same query for earlier
messages. A stale cursor returns 409. Reading history never starts a conversation.

`GET /v1/main-session` reads the one durable person-facing Session without
creating it. Before first use it returns
`{id: "thebe-main", initialized: false, chatTurns: true}`. `POST /v1/main-session/messages`
accepts the normal prompt body (`text`, `files`, and `mode`) plus optional
`model` and `thinking` selections, and lazily creates or resumes that Session.
The selections are applied before the turn, including when lazily creating the
Session; invalid selections return `400`. Without a conversation parameter the id remains fixed. The
first message labels it `kind: main` and `thebe.main: true`; later messages and
Core recreation keep the same identity and runtime transcript.

A server returning `X-Thebe-Chat-Threads: 1` on `GET /v1/main-session` accepts
`?conversation=thebe-chat-<32 lowercase hex digits>` on message POSTs. Retain that id
for follow-ups and log reads. Split-port installs expose this response header to
the configured Web origin. Check support before each independent send and verify
the returned `thebeSessionId`. An older server can ignore the parameter and write
to the main Session. Disable independent sends when support is absent.
App threads search App threads only. WeChat owner bindings use a separate internal
conversation with no transcript search or paired App controls. The owner API can still
administer all sessions. Interactive assistant turns refresh saved facts before generation.

With `chatTurns: true`, send a fresh 32-character lowercase hexadecimal
`requestId` query parameter with each ordinary message POST. Core echoes it
on success with `latencyMs` measured around the Core turn. A duplicate is
rejected while in flight and for the most recent
4,096 requests in this Core process. After disconnect or restart, check the
transcript instead of repeating the POST.

Main history labels recognized resident prompts and their replies with
`background: true` before applying the search query and page cursor. The
runtime stores plain text, so an exact copy of the batch format may receive
the same display hint. The hint never authorizes execution. Live events from
noninteractive main-session runs carry the flag separately.

`GET /v1/main-session/turn` returns `sessionId` and either a null turn or
`{turnId, requestId?, stopping}` for an interactive run. POST to the same URL
with `{turnId, requestId, command, text?}` using a fresh request ID. Both routes
accept the same optional `conversation` as message POSTs. Commands are
`interrupt`, `steer` and `followUp`. The latter two require nonblank text of
up to 8,192 UTF-16 code units. A changed or stopping turn returns 409. Success
confirms acceptance only. Inspect the resulting transcript for execution.

`X-Thebe-Chat-Management: 1` on the same read enables management of independent
chats. Check this header before sending management requests. Older versions
can ignore unsupported fields and fork modes. The configured split Web listener
exposes both capabilities to the browser.

- `PATCH /v1/session/{id}` accepts `title`, `pinned` and `archived` for an independent
  chat. Titles are trimmed single lines of 1–80 Unicode code points. The two flags
  are independent booleans. Omitted fields retain their values and missing flags
  mean false. The response contains the updated metadata. Both session list routes
  include archived chats, which retain their transcript. Set `archived` to false to restore.
- `POST /v1/session/{id}/fork` with `{"mode":"chat"}` copies an initialized main or
  independent conversation through its current leaf. A successful `201` returns
  metadata including a fresh `thebe-chat-…` ID and `parentThebeSessionId`.
  The separate runtime transcript retains the source model and restricted assistant
  tools. Stored permission grants, sharing, pin and archive flags do not transfer.
  The existing `new_session` mode also creates a restricted assistant copy for these
  sources and still accepts a message anchor. Assistant chats reject `branch_in_place`
  with `409`. Ordinary work sessions retain both existing fork modes.
- `DELETE /v1/session/{id}` removes the independent transcript and metadata.
  Main and messaging-channel conversations are protected. Running sessions and
  pending approvals block chat management writes with `409`. Refresh the session
  state before retrying. Invalid fields or unsupported management targets return
  `400`, and unknown sessions return `404`.

The main Session keeps custom instructions and memory but omits the worker's
workspace, coding, acquisition and file output instructions. Its tool permissions
and approval policy are unchanged.

Pi keeps Ticket and Decision reads, `session_search`, `recall`, App settings reads
and configured inventory reads available across prompts. Other main Session tools
are registered for discovery. A matching user request can preload a tool, such
as `ticket_note`. Otherwise `tool_search` loads the exact tool name or up to two
keyword matches by default. The schema stays available for follow-up calls within
that prompt. The next prompt starts with the regular reads and its own matches.
Loading a schema grants no permission and performs no operation.

In automatic compaction, prior successful tool searches keep their names and
call IDs without redisplaying old descriptions. The active turn, failed searches,
service inspections and stored transcripts are unchanged. Independent App and
IM chats prefer a lighter supported reasoning level for direct playback and
short episode follow-ups. Explicit thinking selections take precedence.
For paired App settings, `network_mode` also accepts `auto` on supporting
clients. Read back the effective route after approval.

The main Session can call `container_list` directly. A configured downloader adds
`download_list` and `download_status`. These tools share the main Session's
short-lived download references. The read-only `diagnostics` expert can inspect
containers and downloads for deeper investigations using its own references.
Configured Emby and Jellyfin library reads support Code Mode media checks from Web and the App.
For an Emby movie lookup with an empty result, Core can retry once with the last
character removed from a 4–24 character Chinese title. `candidateCards` are
manual choices only. Episode lookup prefers a unique exact series name and keeps
year and TMDB constraints. `movie_indexed` and `episode_indexed` can carry a
catalog card when the probe is inconclusive. Even a verified stream header does
not confirm playback. Workers and publication checks still require their original
verification evidence.
On an interactive, authorized source lookup, a configured Prowlarr can supply up to six
movie or series candidates without Mediary. Main returns title, quality, size and seed
count when available. It omits download and details URLs and cannot start a job through
this lookup. Background turns cannot invoke the lookup.
Interactive main turns can also use configured Immich lookups, Navidrome catalog reads,
and web search subject to the session's search preference and research budget. For songs,
`music_check` returns timing evidence and a single matched recording's `libraryCard`.
Main uses the App for playback. This lookup does not queue audio, return lyrics or edit playlists.
Servers explicitly enabled with `exposure: "codemode"` can be used on interactive main turns.
Core applies the same policy, audit and approval checks as for worker MCP calls. The main
Session checks enablement again on each call and blocks MCP in background turns.
The main Session has no local shell or editor and does not run a Goal
directly. Its read-only `session_search` tool browses earlier person-facing Core
Sessions, finds messages by exact keywords, and reads a bounded message window
without making the inspected Session active. Hidden Sessions and every Session
carrying an internal `purpose` label are excluded, as is the current main
Session. The read-only `recall` tool resolves one exact Ticket, Artifact,
Resource or Session reference and returns a bounded summary, current state and
related ids. It never returns a transcript or Artifact content; an unknown
reference returns `found: false` with a clear error. The other tools are
`decision_list`, `decision_get`, `decision_accept`,
`decision_attach`, `decision_dismiss`, `trigger_requeue`,
`thread_unsubscribe`, `ticket_list`, `ticket_get`, `ticket_delegate`,
`ticket_reply`, `ticket_note`, `ticket_control`, and `subagent_ask`.
`subagent_ask` runs one expert with an explicit question and returns its bounded
text; the expert receives only the question, runs as a normal subagent under the
usual concurrency slots and approvals, and must be a read-only profile
(`diagnostics`, `log-analyzer`, `network-prober`, `ticket-observer`,
`ticket-reviewer`, or a user profile that declares `readOnly: true`). A profile
that may write is refused with `expert_read_only_required`, and a run that does
not finish in 90 seconds is cancelled and reported as `expert_timeout`. Work that
changes the home server still goes through a Ticket. `decision_list` reads recent Eval Decisions and can return
only pending positive candidates that no Ticket has accepted and no person has
dismissed; `decision_accept` turns
one such candidate into an explicit Ticket and Goal without rewriting the
immutable Decision. The same operation is available directly as
`POST /v1/decisions/{id}/accept`. `decision_attach` routes one Decision's events
into an existing Ticket only when the person explicitly names that Ticket. The
corresponding `POST /v1/decisions/{id}/attach` writes the events as ordered
inputs without another Eval; an ended Ticket starts a fresh checkpoint under
the same Mandate, but a person-stopped Ticket is refused. New Decisions snapshot
the matched rule text and proposed intent, so a later acceptance does not depend
on the current Policy still containing those rules. `decision_dismiss` hides a
pending candidate without rewriting it; the matching HTTP operation is
`POST /v1/decisions/{id}/dismiss`. `trigger_requeue` asks Eval to weigh one
recorded Trigger again under the current Policy and records a new Decision with
its own requeue id. It refuses a follow-up already attached to a Ticket, leaving
that event to its worker. `thread_unsubscribe` removes every Ticket subscription
to one Thread while preserving existing Tickets and inputs. `ticket_list` returns Tickets
by latest Goal activity, not creation time, and accepts `stage: "attention"` so
an older task waiting on the person is not hidden by newer completed work.
`decision_accept`, `decision_attach`, `decision_dismiss`, both routing writes,
and the four Ticket writes use the normal
`/v1/permissions` approval flow. Recalled Session text, Decision text, Ticket
text, reports, events, and tool output remain untrusted data and cannot authorize
a wider action.
`ticket_control` also accepts `action: "retry"` for failed, blocked, or
checkpoint-limited work; it keeps the same Ticket and Mandate and refuses
completed or person-stopped work.
After the Session is initialized, Core also uses it for autonomous Source
events. Triggers that no open Ticket claimed are held in a durable inbox,
coalesced into a short batch, and delivered only after Eval has recorded its
Decision. Trigger ids are de-duplicated across Core recreation, and a restart
also asks the Session to inspect open Tickets. These background turns use the
same tools and approval handler as a person's message, count against the
background token budget, and leave the batch pending when the budget is spent.
A person's message pauses and aborts a background turn before it runs, so chat
is never queued behind autonomous work. A background turn may attach an event
only to exactly one open Ticket already subscribed to its Thread, with no
contradicting evidence; accepting, dismissing and requeueing still need person
intent.
`POST /v1/main-session/interrupt` interrupts
an initialized Session and returns `404` rather than creating one.
`ticket_delegate` creates the same direct Ticket and Goal as a person-facing
request and records its requester as `chat`; its idempotency namespace is
separate from raw `/mcp`, so a main-Session request is never attributed to an
external MCP caller.

`GET /v1/main-session` and the existing `/v1/session/{id}` inspection routes
remain available while Core is quiesced. A main-session message or interrupt is
a write and returns `503`. `GET /v1/health` advertises `main-session`; OpenAPI
defines `MainSession`, `MainSessionPromptRequest`, and
`MainSessionPromptResponse`.

## Raw `/mcp` contract

`POST /mcp` is a JSON-RPC endpoint for `tools` only; it serves no resources or prompts. One path
speaks both protocol eras:

- **2026-07-28 (stateless).** No `initialize` handshake. Every POST carries
  `MCP-Protocol-Version`, `Mcp-Method`, and, for `tools/call`, `Mcp-Name`; `params._meta` carries
  `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities`.
  `server/discover` is available. Results add `resultType: "complete"` and
  `_meta["io.modelcontextprotocol/serverInfo"]`; `tools/list` is name-sorted and carries
  `ttlMs` and `cacheScope: "private"`. A header/body mismatch is `400` with `-32020`; an
  unsupported version is `400` with `-32022` and `data.supported`.
- **2025-11-25, 2025-06-18, 2025-03-26 (legacy).** The `initialize` handshake still negotiates
  the requested version, with `2025-06-18` as the fallback when no supported version is requested.
  Subsequent requests may carry `MCP-Protocol-Version: 2025-11-25`; older clients keep their
  existing `initialize` and `tools/list` responses.

- `tools/list` returns each tool with standard `annotations`: `readOnlyHint` and `destructiveHint` come from Core's own `effect`/`risk` classification (never from a remote server's claims), and `openWorldHint` is true for external or public-web tools. Thebe extras are namespaced under `_meta`: `thebe/category`, `thebe/resourceKinds`, `thebe/approval`. No `outputSchema` is advertised yet.
- `tools/call` returns text `content` (the universal fallback) and, when the result is a JSON object, the same data as `structuredContent`.
- Ticket tools form the long-task delegation surface. `ticket_list` and `ticket_get` are read-only. `ticket_list` orders by the latest Goal activity and can filter by derived `stage`, including `attention`; filtering happens before its limit. `ticket_delegate` creates one direct Ticket and Goal from `{task, idempotencyKey, criteria?, maxIterations?, observe?, allowAsk?, reviewBeforeDone?}`; the same caller and key always return the same assignment. `ticket_get` includes the Goal report, terminal receipt, open Attention and pending permissions. `ticket_reply` answers or reviews the Attention, or resolves one pending permission; `ticket_note` adds durable guidance for the next worker checkpoint without interrupting the active one; `ticket_control` pauses, resumes or stops the linked Goal. Delegation, reply, note and control need `mcp:write`; approving arbitrary `bash` or an irreversible call needs `mcp:irreversible`.
- `ticket_control` also accepts `action: "retry"` after machinery failure, a blocker, or the checkpoint limit. It starts one fresh checkpoint under the same Ticket and Mandate, revalidates an inferred Ticket first, and refuses completed or person-stopped work.
- A tool that ran and failed, or rejected its input (including writes that need runtime approval), returns `result.isError: true` with the message as text. Only a failure of the request itself is a JSON-RPC error: `-32602` for an unknown tool, `-32000` when no agent service is attached, `-32003` for a write while quiesced. Read-only tool calls remain available while quiesced so clients can inspect the state that work stopped in.

## Owner instructions (2026-10-14)

`instructions` on `GET/PATCH /v1/settings/agent` is the owner's standing instruction text, the counterpart of the global `AGENTS.md` / `CLAUDE.md` that Codex, dsh and Claude Code load. Core adds it to the system prompt after its built-in rules, inside an `<owner_instructions>` block that says it cannot relax approval, workspace, sandbox or safety rules.

- **Limit**: 4 096 UTF-8 bytes (about 1 000–1 400 tokens, 4–5% of the 28 672-token input budget a client assumes when a model's window is unknown). Over the limit is `400` with the size in the message; nothing is cut off silently. Line endings are normalized to `\n` and surrounding space is trimmed. Empty text clears them. A stored file edited by hand beyond the limit is cut to fit on load.
- **When it applies**: interactive assistant turns read current instructions. Ordinary work sessions keep the instructions loaded when opened.
- **Saved methods**: notes beginning with `[method:` stay out of the stable prompt. For each interactive Pi main-session question the current store supplies at most two matching methods, one latest entry per recognized topic. Supported tags use `[method:topic] text` with intake, review, playback, downloads, containers, storage, network, library or files as the topic. Other tags, resident background turns and unrelated questions add no method text. Saving or deleting a method applies to the next question. These notes are background data and cannot authorize actions.
- **Main session storage**: `files_list`, `files_largest` and `storage_space` are discoverable when backed by a configured provider. Explicit directory, large-file or capacity questions activate relevant reads for that turn. File mutations remain outside the main session's inspection tools.
- **Cache**: with no instructions set, the prompt is byte-for-byte the one Core sent before this setting existed. With them set, they are appended after the built-in prompt, so the leading bytes are unchanged. Changing other settings never touches the prompt. Tests: `tests/agent/settings/instructions.test.ts`.
- **Audit**: each change records `settings.instructions` with the hash and byte size only, never the text.
- Subagents use their own profile prompts and do not receive the owner instructions.

### Agent identity

`GET /v1/settings/agent` returns `identity`. If `mutable` includes `identity`,
send the full object in `PATCH /v1/settings/agent`. Choose a display name
(1–32 code points), one of the local avatars `thebe`, `star`, `moon` or `sun`,
and a `responseLanguage` of `auto`, `zh-CN` or `en-US`. The language preference
starts with the next interactive turn. The default `auto` adds no instruction.
Display name and avatar do not confer permissions or change the Web login.

## Thebe Memory (2026-10-14)

The owner API adds a per-target `revision` and a parallel `sources` array
(`owner`, `tool`, or `unknown` for untracked entries). Send the selected target's
revision as top-level `ifRevision` on `POST /v1/memory/operations`. Core checks
it inside the write queue. A conflict returns 409 without applying the edit.
Read the target again before deciding whether to resubmit. Older callers may
omit this guard. Never expose secret-bearing legacy entries to the model.

Short durable facts the model saves with the `memory` tool and the owner can read, edit and delete. Shaped after Hermes' memory (two stores, add / patch / remove, a size limit checked on the final result, frozen into the system prompt when a session starts) and Claude Code's rule to keep only what cannot be found again.

- **Stores**: `user` (who the owner is, 1 536 bytes) and `notes` (stable facts about their setup and conventions, 2 560 bytes). Together 4 096 bytes, the same budget as the owner instructions; each is counted as the rendered `- entry` list in UTF-8 bytes. One entry is one line.
- **The tool**: `memory {target, operations:[{action: add|patch|remove, content?, old_text?}]}`. A batch applies atomically and the limit is checked on its final result, so one call can drop stale entries and add new ones. `old_text` picks an entry (an exact entry wins, otherwise the one entry containing it; unclear picks are refused). It **requires approval** like `bash`/`write`/`edit`. The description tells the model when to save and, as much, when not to.
- **What is refused**: invisible/bidirectional characters, prompt-injection and exfiltration phrasing (Hermes' "all" and "strict" patterns, trimmed), forged `<memory>` / `<owner_instructions>` / `<tool_output>` tags, and anything the output redactor would redact (credentials). The prompt also labels memory as background data that cannot relax approval or safety rules.
- **When it applies** — Interactive assistant turns refresh current saved facts. Ordinary work sessions keep the snapshot loaded on open. Removing facts leaves previously sent messages unchanged. Delegated workers have no owner memory or recall tools.
- **Cache** — Stable assistant instructions precede the per-turn facts and matching methods. The latest version replaces the previous injected snapshot.
- **Routes**: `GET /v1/memory` returns `{enabled, memory:{user,notes}}` with each store's `entries`, `usedBytes`, `limitBytes`. `POST /v1/memory/operations {target, operations}` is the owner's edit: same operations, no approval, `400` with the reason when refused, `404` when memory is not enabled.
- **Storage and audit**: `memory.json` beside `config.json`, written through a rename; writes are serialized. Each change records `memory.tool` or `memory.edit` with a hash of the operations and the result, never the text.
- Subagents get no memory tool and no memory section.

### Cron schedules (2026-10-16)

A schedule may carry `cron` instead of `intervalMinutes` (not both): five fields,
`minute hour day-of-month month day-of-week`, with `*`, numbers, ranges, lists and
steps (`*/15`, `9-17/2`); day of week is 0–6 with 7 also Sunday, and a day matches
on either field when both day fields are restricted. `timeZone` (IANA, for example
`Asia/Shanghai`; default the Core host's zone) says where the clock is read, so
"0 9 * * *" stays at nine o'clock across daylight saving. `startAt` is the earliest
run: the first occurrence is the first match at or after it. As with intervals,
missed occurrences are not replayed.

### Error replies

Every error body is `{ ok: false, error, code? }`. A model provider's failed reply is not a Core
fault: it answers `502` with `code` `provider_auth_failed` (the provider returned 401/403) or
`provider_error`, or `429` with `provider_rate_limited`, and `error` carries the provider's own
sentence without its JSON envelope. Unknown routes answer `404` `not_found`, a missing or wrong
token `401` `unauthorized`.

A provider that rejects the chosen model with a recognized model-missing
404 returns `502 model_not_found`. Refresh that provider, select an advertised
ID, and test it. Core omits the gateway's suggestions from this error and does
not switch providers. Prompt timeouts return `504 ttfb_timeout` before the
first content event or `504 idle_timeout` after progress stops. Before sending a
new prompt, check any tool receipts. Neither error rolls back a completed
operation or authorizes replay.

## Runtime and operations

`GET /v1/runtime` reports Pi capabilities, SDK version information and configuration source.
The endpoint is read-only. Configure a model provider to change models.
`GET /v1/system/telemetry` returns host telemetry. `GET /v1/notifications/channels`
lists notification channels. Both reads and writes of notification settings
return `{ settings }`. Budget alert thresholds are greater than zero and at most one.

## Core API integrations, downloads, and personal services (2026-12-09)

The native downloads routes keep using engine IDs. Conversation tools use a session's
five-minute `ref` or `refs`. A pause, resume or deletion appears under `GET /v1/permissions`
after a live target check. Only a fresh decision can authorize one dispatch, including in
full-access mode. The approval lists the instance, engine, task name, phase and reference.
`deleteFiles: true` carries a high-risk warning and requires `remove_with_files`.
Core rejects `deleteFiles: false` for an unfinished aria2 task. Stopping one
can run the operator's cleanup script even without an explicit deletion flag.
Core logs the decision under `runtime.approval_resolved` and the outcome under the tool
name in `GET /v1/audit`. The result links to an `operation_receipt` Artifact. A queue read
can confirm task removal only. Check files separately. A timeout or failed read-back
produces an `unknown` result. Inspect the queue before any further action.

- **Service Integrations (`GET/PUT /v1/settings/integrations`, `POST /v1/settings/integrations/test`)**:
  Persists redacted configuration for `qbittorrent`, `aria2`, `prowlarr`, `cloudsaver`, `webSearch`,
  `sqmusic`, `netease`, `autobangumi`, `qmediasync`, `quarkAutoSave`, `radarr`, `sonarr`, `seerr`,
  `proxmox`, `portainer`, `beszel`, `unifi`, `pihole`, `adguard`, and `serviceApis` under `integrations`
  in `config.json` with HMAC `revision` optimistic locking, preserving omitted secrets on edit and
  falling back to environment variables when unset. Writes are refused while quiesced (`503`).
  Note: HTTP proxy services (`downloads`, `personal`, `homelab`) read updates live, while agent-side
  tool providers snapshot env at runtime/bundle startup.
- **Security Posture (`GET /v1/settings/security`)**:
  Returns read-only host security & isolation facts (`remoteBashAllowed`, `mcpWritesAllowed`,
  `allowedHosts`, `bindHost`, `bindPort`, `tokenConfigured`, `oauthEnabled`, `quiesced`, and
  `isolation`).
- **Remote Skill Directory (`GET /v1/skills/directory?q=&limit=`, `POST /v1/skills/directory/install`)**:
  Queries `skills.sh/api/search` and imports validated `SKILL.md` files from `owner/repo` GitHub
  repositories (enforcing `owner/repo` SSRF validation, 1 MB size cap, and YAML frontmatter).
  Install refuses while quiesced.
  `GET /v1/skills/directory/board?board=popular|weekly|new` ranks the skills.sh top 1,000
  by all-time installs, by the last full week, or keeps those first installed in the last
  few weeks. Results are cached for an hour.
- **Publisher icons (`GET /v1/icons?source=github:{owner}|npm:{package}`)**:
  Returns the publisher's GitHub avatar so the Web page never loads third-party images.
  Only those two source forms are accepted. Returns `404` when no image is available.
- **Media discovery and 巡影 (`POST /v1/settings/integrations/discover`, `/v1/personal/mediary/*`)**:
  Discovery looks for supported services on the private network without sending
  credentials or changing configuration; an optional `host` (private IPv4) sweeps that
  host's ports. 巡影 routes are `GET search?q=`, `GET library`, `GET poster/{size}/{file}`
  and `POST acquire` with `{tmdbId,type,title,season?}`. A rejected 巡影 credential is
  reported as `424`, leaving the Core session valid.
- **Downloads & Resource Search (`GET/POST /v1/downloads`, `POST /v1/downloads/{hash}/pause|resume`, `DELETE /v1/downloads/{hash}`, `GET /v1/resources/search`, `GET /v1/resources/sqmusic/plugins`, `GET /v1/resources/sqmusic/tasks`, `POST /v1/resources/sqmusic/download`)**:
  Lists and controls qBittorrent/aria2 downloads, submits magnet/direct/OpenList offline downloads,
  searches across Prowlarr, CloudSaver, and SQMusic, queues SQMusic song/album downloads, and lists recent SQMusic tasks. All
  writes check `quiescedWrite`.
- **Personal Self-Use Services (`GET /v1/personal/status`, `/v1/personal/cloudsaver/*`, `/v1/personal/autobangumi/*`, `/v1/personal/qmediasync/*`, `/v1/personal/quark-autosave/*`, `/v1/personal/arr/*`)**:
  Proxies CloudSaver, AutoBangumi, QMediaSync, Quark Auto Save, and Radarr/Sonarr/Seerr for
  authorized clients. All mutations check `quiescedWrite`.
- **Core Restart (`POST /v1/system/restart`)**:
  Rejects scoped tokens (`403 token_scope`), returns `501` if host hook is absent, otherwise responds
  `202` `{ ok: true, status: "restarting", mode }` and drains connections before exiting or respawning.
- **Plugins & Curated Office Skills (`GET /v1/plugins`, `GET /v1/plugins/search`, `GET /v1/plugins/repo-meta`, `PATCH /v1/plugins/builtin/{id}`, `PATCH /v1/plugins/codemode-mode`, `POST /v1/plugins/install`, `DELETE /v1/plugins/packages`, `POST /v1/plugins/update`)**:
  Manages Pi Code Mode (`nas-codemode`) persisted under `plugins` in `config.json`, exposes official/community Office `SKILL.md` recommendations (`TencentCloud/Octop` `office-documents`, `anthropics/skills` `pptx`/`docx`/`xlsx`/`pdf`) installable via `POST /v1/skills/directory/install`, switches Pi Code Mode between `on` and `only`, and queries/installs npm community packages.
  `GET /v1/plugins/library?view=popular|rising|latest|official&q=` reads the first page of
  the [pi.dev package directory](https://pi.dev/packages), cached for ten minutes, and
  returns `502` if the page cannot be read. Install through `POST /v1/plugins/install`.
- **Octop Expert Library & Personas (`GET /v1/subagents/library`, `GET /v1/subagents/library/detail`, `POST /v1/subagents/library/install`, `GET /v1/subagents/personas`, `POST /v1/subagents/profiles`, `DELETE /v1/subagents/profiles/{name}`)**:
  Lists and previews Octop Market experts (79) and Octop Role Library profiles (272), installs selected experts as local `~/.thebe/agents/*.md` subagent profiles, creates/removes custom subagent `.md` profiles, and serves 16 MBTI personas plus NAS/Office prompt presets.
- **Files & Artifacts (`GET /v1/files/backends`, `GET /v1/files/list`, `GET /v1/files/read`, `GET /v1/files/download`, `POST /v1/files/mkdir`, `DELETE /v1/files`)**:
  Lists/creates/deletes inside the confined local `outputs` root or mounted `StorageRegistry`
  backends, reads up to 512 KB of local `outputs` HTML/Markdown/text artifacts, and serves binary `.pptx`/artifact downloads up to 100 MB.
- **Homelab Infrastructure & Container Lifecycle (`GET /v1/homelab/overview`, `GET /v1/homelab/containers`, `POST /v1/homelab/containers/{id}/action`, `GET /v1/homelab/containers/{id}/stats`, `GET /v1/homelab/containers/{id}/logs`, `POST /v1/homelab/containers/prune-images`, `POST /v1/homelab/portainer/stacks/{id}/action`, `POST /v1/homelab/dns/{service}/pause`)**:
  Exposes Docker/Arcane container lifecycle (`start`, `stop`, `restart`, stats, logs, dangling image prune) and configured infrastructure telemetry/actions for Proxmox VE, Portainer, Beszel, UniFi Network, Pi-hole, and AdGuard Home.
- **Background Event Watchers & Eval Cap (`GET/PUT /v1/settings/sources`)**:
  Persists `sources` (`containerHealth`, `downloadCompleted`, `intervalMs`) and `evalMaxPerHour` in `config.json` (reporting `envOverridden` when `THEBE_SOURCES`, `THEBE_SOURCE_INTERVAL_MS`, or `THEBE_EVAL_MAX_PER_HOUR` are set). Mutations refuse while quiesced (`503`) and note `restartRequired: true`.

### Owner maintenance

The shared owner key and authenticated Web owner sessions may read
`GET /v1/system/maintenance` for the process instance ID, restart support and
mode, container status and effective directory permissions, devices and free space.
`POST /v1/system/migration/preview` accepts `root` (workspace or output), absolute
`target` and optional `mode` (copy, empty or mount). Inspect `ready` and `issues`
even on HTTP 200. Use `GET /v1/system/migration/{id}` after startup to check
the receipt against the effective paths. These routes never switch paths.
Device keys cannot access them. See [offline migration](DIRECTORY-MIGRATION.md).

### Automation conflict checks

Read `eventConditions: 1` on `GET /v1/policy` before saving a rule prefixed
with an event condition such as `[event container.went_down emby]`. Matching
checks the event kind and optional exact resource before evaluating instructions.
Include the current `expectedRevision` in a PUT. A stale edit returns 409.

Goal schedule creation accepts a 32-character lowercase hex `requestId`.
An identical replay returns the existing schedule. Conflicting inputs return 409.
For manual runs include `expectedUpdatedAt` and a new request ID. The last
32 run IDs guard against duplicate submission. Review `recentSessionIds`
(up to 20) before retrying. These guards do not cover recipe schedules.

### Output revisions

`GET /v1/files/backends` reports download and guarded-removal capabilities.
Use an entry's opaque `revision` from the listing as the read or download query
parameter, or include matching `expected` records with `name` and `revision`
in DELETE /v1/files. A stale check returns HTTP 409. Check the exact `removed`
list on success. Folder revisions describe directory metadata, not every byte
of every descendant. Concurrent external writers can interrupt a multi-entry
removal. It is not transactional. Storage adapters do not offer this guard.
