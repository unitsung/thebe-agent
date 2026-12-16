# Audit 2026-12-15 Execution Handoff

## 最新进度 · 2026-12-16

本次从 `1e71d30` 执行到 `000c27f`。Track C 和 Track W 已完成，Track D 继续暂停。V01 整库回归、默认发布检查与浏览器验证通过，独立包的生产依赖审计仍受 `semver@7.8.5` 阻塞。下一步为独立依赖修复与复验。详见 [验收报告](VERIFICATION.md)。

以下是执行前的历史交接快照，保留用于追溯。

## Historical handoff

Date: 2026-12-16
Workspace: `/Users/unitsung/Documents/Code/thebe/thebe-agent`
Branch: `dev` at `e6925c6` (`origin/dev` is at `e473352`; 17 local commits are not pushed yet)
Progress Ledger: `/Users/unitsung/Documents/Code/thebe/.audit/core-web-fixes-1215.tsv`

## 1. Current State Summary

- **Spec & TDD Split:** Complete (`9be4468`). Full analysis and baseline remain preserved in [ANALYSIS.md](ANALYSIS.md) and [BASELINE.md](BASELINE.md); strict rules are in [RULES.md](RULES.md).
- **Track C (Core, Non-DSH):** `C01`–`C14` are complete and locally committed with `git commit -s` (`ae7420f`..`16ef16b`). Only **`C15`** remains in Track C.
- **Track W (Lite Admin `web/` &配套接口):** `W01` (`3ab41ed`) and `W02` (`e6925c6`) are complete and locally committed. **`W03`–`W09`** remain.
- **Track D (DSH `src/adapters/dsh/`):** **Untouched and deferred** (`D01`–`D06`) pending user decision on whether to keep or remove DSH.
- **Working Tree:** Clean on `dev` except this handoff update (no un-committed code changes from `C15` were made).

### Completed Cards (Reference `.audit/core-web-fixes-1215.tsv` & Git Log)

| Card | Commit    | Summary                                                                                                                      |
| ---- | --------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Spec | `9be4468` | Archive 2026-12-15 audit (`ANALYSIS.md`, `BASELINE.md`, `RULES.md`) and pre-TDD task split                                   |
| C01  | `ae7420f` | Dynamic `FilesProvider` proxy for `pipelineBook` via `StorageRegistry`                                                       |
| C02  | `789b610` | Enforce `nonInteractive: true` and background forbidden-write guard on resident turns                                        |
| C03  | `655b51b` | Scope `runPrompt` locks/`nonInteractiveRuns`, direct `MAIN_SESSION_ID` interrupt, `pauseForPerson`                           |
| C04  | `38dfd4c` | Single-flight `openSession`, read-safe history, `promptLocks` reap guard, serialized `updateMeta`                            |
| C05  | `7e7492c` | Preserve cancelled Goals, sync `ticketRecovery`, retain `PipelineAdvancer`, guard `devices` load                             |
| C06  | `d4a5c6b` | Protect active `prune`, persist before cache, link schedules to Tickets, read-only views                                     |
| C07  | `436f453` | Interrupt timed-out eval, isolate `setActive`, in-memory `testModel`, `/mcp` caller key & audit                              |
| C08  | `ed9b666` | Dynamic `bootstrapThebe` getters (`runtime`/`agent`/`model`) and `quiesce` timer/watcher cleanup                             |
| C09  | `374e491` | Defer busy streaming IM turns and harden Feishu/QQ/WeChat/Telegram/iMessage adapters                                         |
| C10  | `9e936dd` | Strip `bash` from `readOnly` expert subagents and mount `.thebe/mcp.json` for subagents                                      |
| C11  | `693c0e5` | Centralize `INTEGRATION_SERVICE_DESCRIPTORS`, clear env secrets, align `hotReload` metadata                                  |
| C12  | `d99b6d0` | Fix Node POST SSE abort, `sessionLogStream` replay leak, `compat` cursor, and OAuth SSE close                                |
| C13  | `c0d5b74` | Enforce `quiescedWrite`, route bounds, OAuth pairing/discovery, stdio MCP, and input parsing                                 |
| C14  | `16ef16b` | Fix CLI `export --format both`, `parsePairs`, flags, and TUI overlay/quit/bash/settings routing                              |
| W01  | `3ab41ed` | Add `web/tsconfig.json`, `oxfmt` release/CI gates, inline SVG favicon, and `qrcode-generator` MIT notice                     |
| W02  | `e6925c6` | Forward OAuth `allowedHosts` to Admin Web, await aux server closes, `builtin` skill disable, root/500 guard, `decodeSegment` |

## 2. Remaining Work Queue

Both `C13` and `W02` prerequisites for `C15` are now satisfied, so execute in this order per [README.md](README.md) and [RULES.md](RULES.md):

1. **[C15](tasks/C15.md)** — `openapi.ts` / `CORE-PRODUCT-HTTP.md` / `src/architecture.test.ts` (`"mcp"`) / `user-config` extraction / `src/testing/web-compat/` cleanup
2. **[W03](tasks/W03.md)** — `AdminApiError`, `cache: "no-store"`, 401 auto-logout, session lock reset, `ErrorBoundary`
3. **[W04](tasks/W04.md)** — Non-blocking MCP offline refresh, live probe health states, read-only delete guard
4. **[W05](tasks/W05.md)** — `Schedules` & `Skills` validation, inline errors, dialog `open()` race & double-click guard
5. **[W06](tasks/W06.md)** — `Push` `NaN` fix, `Connectors` cleanup/typing, `Unavailable` empty state, `Overview` health exposure
6. **[W07](tasks/W07.md)** — Responsive dialogs/tables, `.check` styling, complete bilingual enums & placeholders
7. **[W08](tasks/W08.md)** — Regression tests for `web/tests/` (`api`, `locale`, forms) & `admin-web` OAuth Host checks
8. **[W09](tasks/W09.md)** — Minimal operations forms (maintenance quiesce toggle, token budget/policy, agent/permissions/runtime, read-only audit) within Lite Admin's non-chat boundary
9. **[V01](tasks/V01.md)** — Final full-repo regression, `check-release.sh`, `check:pack`, and real browser verification
10. **Deferred:** **Track D ([D01](tasks/D01.md)–[D06](tasks/D06.md))** remains paused until the user decides whether to keep or remove `src/adapters/dsh/`.

## 3. Pre-Inspected Findings for `C15` (Ready to Implement Next)

No code edits were started for `C15`. Read-only inspection before stopping confirmed the exact targets:

- **OpenAPI / Route Drift (`src/delivery/http/openapi.ts` vs `src/delivery/http/routes/*.ts`):**
  - `openapi.ts` currently declares **190** operations; mounted routes in `plugins.ts`, `files.ts`, `downloads.ts`, `personal.ts`, `homelab.ts`, `integrations.ts` (`/v1/settings/integrations*`), `settings.ts` (`/v1/settings/security`, `/v1/settings/sources`), `skills.ts` (`/v1/skills/directory*`, `PUT /v1/skills/{name}/content`), `system.ts` (`/v1/system/telemetry`, `/v1/system/restart`), `subagent.ts` (`/v1/subagents/library*`, `/v1/subagents/personas`, `POST/DELETE /v1/subagents/profiles*`), and `mcp-approvals.ts` (`/v1/mcp-approvals*`) are missing or partial in `openapi.ts`. Add an automated route-vs-OpenAPI consistency test (e.g., in `src/delivery/http/handler.test.ts`).
  - Specific schema/operation mismatches confirmed in `openapi.ts`:
    - `POST /v1/session/{id}/fork` (`openapi.ts:1526`): missing `response: 201`.
    - `DELETE /v1/push/devices/{registrationId}` (`openapi.ts:215`): needs `202` documented (`routes/health.ts:229` returns `202` when pending relay revocation sync).
    - `GET /v1/session/{id}/log` (`openapi.ts:1393`) and `GET /v1/subagents/{runId}/log` (`openapi.ts:658`): missing `streamResponse: true` (JSON default + SSE stream).
    - `GET/PUT /v1/notifications/settings` (`openapi.ts:258,265`): `routes/notifications.ts:76,87` wrap response in `{ settings }`.
    - `Health` (`openapi.ts:1981`): missing `im` property (`routes/health.ts:29`).
    - `PushOutboxStatus` (`openapi.ts:2119`): missing `quotaResetsAt` (`http-helpers.ts:143`).
    - `OAuthPairingCode` (`openapi.ts:2773`): missing `issuer` and `resource` (`routes/oauth.ts:22-23`).
    - `Skill` (`openapi.ts:3643`): missing `editable` (`agent/extensions/product.ts:20`).
    - Dead code: `router.ts:282` (`path === PRODUCT_HTTP_PATH.capabilities`) and unused `ProductGoalList` (`openapi.ts:5129`).
    - `usage.ts:57,69`, `agent/usage/budget.ts:642,656`, `agent/interface.ts:193`, `openapi.ts:2858-2860`: validation checks `item <= 0 || item > 1` (`(0, 1]`), while error text/description says `"strictly between 0 and 1"` and OpenAPI omits `exclusiveMinimum: true`.
- **`docs/CORE-PRODUCT-HTTP.md` Contradictions Confirmed:**
  - L89 mentions `tool_search` while L420 explicitly states there is no `tool_search` discovery call; L286 lists retired `ask | read-only | full-access` while L146 uses `plan`, `manual`, `acceptEdits`, `bypassPermissions`.
- **Architecture & Shared Config Confirmed:**
  - `src/architecture.test.ts:14`: `deliveryRoots` only includes `["cli", "http", "tui"]` and needs `"mcp"`.
  - `thebeUserConfigPath()` and `loadThebeUserConfig()` live in `src/adapters/pi/config/provider-config.ts:155,181` and are imported by `src/app/bootstrap.ts:62`, `src/app/integrations-config.ts:4`, and `src/app/storage-config.ts:13`. Move them to `src/app/config/` (re-exporting in `provider-config.ts` if external/Pi callers keep compatibility without modifying `src/adapters/dsh/`).
- **Cleanup / Workspace Checks:**
  - `src/testing/web-compat/` contains only empty subdirectories (0 files) and can be removed in `C15`.
  - External detached worktree `/Users/unitsung/Documents/Code/thebe/thebe-agent-spec` (`0494755`) exists — do **not** delete without explicit user approval.

## 4. Environment & Verification Notes for Next Agent

- `rg` is not installed in `zsh`; use `grep -rn` or `git grep`.
- Husky `pre-commit` enforces `oxfmt`, `oxlint`, `npm run typecheck` (both `tsconfig.json` and `web/tsconfig.json`), `npm run lint`, `npm run test:changed`, and `commitlint` (imperative subject, body lines <= 100 chars).
- Keep `src/adapters/dsh/` completely untouched until the user decides on Track D.
- Do not push commits (`dev` is intentionally local) unless explicitly requested.

### Suggested Skills

- `tdd` (`/Users/unitsung/.gemini/config/skills/tdd/SKILL.md`) for Red → Green → Commit workflow on `C15` and `W03`–`W09`.
- `codebase-design` (`/Users/unitsung/.gemini/config/skills/codebase-design/SKILL.md`) when extracting shared `user-config` and aligning OpenAPI boundaries in `C15`.
- `orca-cli` (`/Users/unitsung/.agents/skills/orca-cli/SKILL.md`) for real browser verification in `V01`.
