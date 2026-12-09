# Core Web and TUI controls

Open Core's `/web/` and connect with the Core token. In **聊天**, use **会话工具** to browse branches, inspect usage and the latest summary, manage conversation history, or send a message while a turn runs. Ordinary prompts and delegation use the same Core session and approval rules as the TUI.

## Desktop, search, and wallpaper

The Dock shows a search button at the left (⌘K or Ctrl+K also opens it), pinned apps in the middle, and recent apps on the right. Spotlight search finds apps, settings tabs, and desktop actions; there is no separate launchpad. In **设置**, **桌面与程序坞** chooses one of five built-in wallpapers, toggles the search button, Dock magnification, and recent apps, and reorders pinned apps by dragging or with the up/down buttons.

The wallpaper picker has two tabs. **内置壁纸** lists the built-in backgrounds; **自定义壁纸** adds up to eight of your own by pasting an image URL (`https` or a `data:image` URL) or uploading a file up to 1.5 MB. Custom wallpapers are saved in this browser only; deleting one falls back to the default when it was selected. The status bar and Dock share one frosted-glass treatment.

**设置** uses a left sidebar of categories with a scrolling content pane. The sidebar stays usable on phone widths; on narrow screens it narrows rather than pushing the form off-screen.

## Delegate a Ticket

1. Open **主管** and describe the outcome you want, then select **交给后台工单** in its conversation, or open **工单** and select **在主会话委派**. Either way this creates a Ticket directly.
2. Track the Ticket in **正在执行**; open it to see the Assignment, current progress, a live execution log, pending approvals, Attention, and Reports. **查看完整报告** opens the final report Artifact when the run produced one.
3. Answer what needs a person in **需要你**, or open the Ticket with **打开工单**.
4. Read recent conclusions and their evidence in **最近报告**. The page refreshes open Ticket details and retries after connection failures.

**直接创建** in **工单** is the explicit HTTP delegation form. If the response is lost, re-submit the same task and title in the open form to reuse its request key.

## Review proactive suggestions

Open **收件箱** to review what Core noticed. The page opens on the content: pending suggestions and recent decisions, with the current watch mode shown in the header. **待处理** lists positive suggestions that are not yet taken on. **批准执行** creates a Ticket, **附加到工单** records the suggestion on an existing Ticket, and **忽略** hides it without changing the Decision. **最近决策** keeps the full record, including what Core would have done and what it did not take on.

The watch policy lives in **收件箱配置 · 观察策略**, a collapsed section at the bottom of the page. **关闭** records events without weighing them, **仅观察** weighs each one against your rules and records a suggestion without acting, and **自动接管** turns a positive judgment into a Ticket and runs it. Add plain-language rules, choose the evaluation model, and save the policy there.

## Run a subagent

1. Open **子代理** and choose an existing parent session and a profile.
2. Enter the task and select **启动**.
3. Open a run to read its log and result. When Core emits a pending approval for the parent, open the parent conversation or the notification center to decide it.
4. Select **取消运行** while the subagent is queued or running. Core retains the run and its terminal result.

The log reconnects with a fresh snapshot for the same run. The current run replaces the previous snapshot, so reconnecting does not duplicate log entries. A subagent gets its selected profile and explicit task. Core still controls isolation, permissions, and concurrency.

A read-only expert can also be asked from the main conversation without starting a run yourself. The main Session has a `subagent_ask` tool for `diagnostics`, `log-analyzer`, `network-prober`, `ticket-observer`, `ticket-reviewer`, and any user profile marked `readOnly: true`. The expert receives only the question, and its bounded answer returns to the conversation. A write-capable profile is refused, and a fix still goes through a Ticket.

## Watch and pause background work

Open **子代理** and read **后台进程** for executor load: how many runs are queued and running, the configured concurrency limit, and which sessions are running now. Select a session to open its conversation.

**暂停后台调度** stops new background work and holds queued work; runs already in progress continue. The page shows a banner while Core is paused, and **恢复后台调度** clears it. The same state appears as `quiesced` on `GET /v1/system/status`, and this control does not affect chat.

## Browse capabilities and diagnose a container

Open **机器与服务** and read the container cards in **容器运维**; each card shows the service's brand tile, container count and state, health, and image, with log, start/stop, and restart actions. **可用能力** below the services lists every homelab capability from `GET /v1/capabilities` with its category, permission, approval, and write badges; the search box filters by name, id, description, or category.

**下载与资源** splits its queue and resource search into the same compact input style used elsewhere in Settings: a single-line search field with a small submit control, not a full-width button. **文件与产物** shows directories and files as a card grid with type icons, size, time, and hover actions for preview, download, and delete.

Media and personal services are separate apps: **影视媒体** holds AutoBangumi, QMediaSync, and 影视请求 (Radarr / Sonarr / Seerr), while **网盘服务** holds CloudSaver and Quark Auto Save.

**插件中心** shows built-in plugins and community packages as cards with real brand icons, a GitHub repository pill, and a star-count or npm-version badge. Core fetches those figures server-side through `GET /v1/plugins/repo-meta?repo=owner/name` (or `?npm=package`) and caches them for ten minutes, so the page CSP never blocks a third-party badge host; a badge renders only once its figure loads, and an offline or rate-limited Core shows the pill alone.

Select **诊断** on any listed container. Core collects its inspect, log, and host facts, returns a structured finding with observations, and offers recommendations. A recommendation that writes, such as restarting the container, stays approval-gated and needs the normal on-device confirmation. The diagnosis reads the container's own state, health, and log facts, so a host summary or a log-only error never stands in for the container state.

## Command checklist

Canonical names and aliases match the [TUI command registry](../src/delivery/tui/commands/registry.ts). Web actions take effect through the browser controls in this table.

| TUI command and aliases                                       | Web action or owner                                                                                                                                         |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `help`                                                        | This checklist and the relevant app's control labels. The slash-command palette belongs to the TUI.                                                         |
| `new`                                                         | **聊天**, create a new conversation.                                                                                                                        |
| `resume`, `sessions`, `continue`                              | **聊天**, select a saved session.                                                                                                                           |
| `model`, `models`, `mo`                                       | **聊天**, select a model. Core supplies its runtime's model list.                                                                                           |
| `agents`, `agent`                                             | **主管**, **工单**, and **子代理** show delegated work.                                                                                                     |
| `thinking`                                                    | **会话工具**, select the current session's reasoning level. The DSH adapter does not expose per-session reasoning levels.                                   |
| `goal`                                                        | Hand it over in **主管**, or delegate in the Main Session and read the Ticket in **工单**.                                                                  |
| `compact`, `summarize`                                        | **会话工具**, compact context in Pi or DSH.                                                                                                                 |
| `summary`                                                     | **会话工具**, read the latest automatic summary.                                                                                                            |
| `history`, `messages`, `message`                              | **聊天**, read or refresh the transcript.                                                                                                                   |
| `clear`                                                       | **会话工具**, clear the visible transcript. Use **显示历史** or refresh to restore the view.                                                                |
| `revert`, `undo`, `unrevert`                                  | **会话工具**, move or restore the current Pi history position. Files, commands, and service changes remain in place. DSH does not support these operations. |
| `fork`                                                        | Fork at the current end from the session list or select a user turn in **会话工具**. DSH does not support forks.                                            |
| `tree`                                                        | **会话工具**, browse saved conversations by parent and switch to a branch.                                                                                  |
| `session`, `usage`, `status`                                  | **会话工具** shows session context and usage. **设置** shows the background usage budget.                                                                   |
| `export`                                                      | **会话工具**, download the runtime's HTML or JSONL export. DSH exports retained runtime events.                                                             |
| `copy`                                                        | **会话工具**, copy the latest response to the browser clipboard.                                                                                            |
| `name`, `rename`, `delete`                                    | Use the session list's context menu to rename or delete a saved conversation.                                                                               |
| `permissions`, `permission`, `access`                         | Set the Core mode in **设置** or a session override in **会话工具**.                                                                                        |
| `settings`                                                    | Open **设置**.                                                                                                                                              |
| `config`                                                      | Manage host configuration through [deployment](DEPLOYMENT.md) and [configuration](configuration.en.md).                                                     |
| `hotkeys`                                                     | Use the controls' browser focus and the browser's navigation shortcuts. The TUI keymap belongs to the terminal.                                             |
| `login`, `connect`, `provider`, `custom`, `endpoint`, `proxy` | **设置**, **模型提供商**. The runtime lists the supported auth methods. Pi exposes custom endpoints. DSH uses its configured provider and API key.          |
| `logout`                                                      | **模型提供商**, select the provider, then **退出登录**.                                                                                                     |
| `skills`, `skill`                                             | **技能与工具**, inspect and manage skills.                                                                                                                  |
| `mcp`                                                         | **技能与工具**, inspect and manage MCP servers and tools.                                                                                                   |
| `pair`, `oauth`, `connector`, `connections`, `grants`         | **设置**, **配对与连接**, issue a code or view and revoke MCP OAuth connections.                                                                            |
| `notifications`, `notification`                               | Open **通知中心** for notification settings and delivery records.                                                                                           |
| `subagent`, `subagents`                                       | **子代理**, inspect profiles, run logs, and results, or start and cancel a run.                                                                             |
| `interrupt`                                                   | **聊天**, stop the current reply.                                                                                                                           |
| `allow`, `deny`                                               | Answer the pending request in chat, the Ticket, or the notification center.                                                                                 |
| `followup`                                                    | **会话工具**, **消息队列**, send a follow-up while Pi is running. DSH exposes one active-input channel, without a separate follow-up queue.                 |
| `theme`, `themes`                                             | Web uses its own appearance and desktop settings. The TUI color palette belongs to the terminal.                                                            |
| `tui`                                                         | Terminal-only display mode. Web uses its dock, floating windows, and narrow-screen layout.                                                                  |
| `quit`, `exit`, `q`                                           | Disconnect from Core or close the browser tab. The Core service continues running.                                                                          |

## Settings checklist

The [TUI settings menu](../src/delivery/tui/overlays/settings-menu.ts) defines these settings.

| TUI setting                                                   | Web action or owner                                                                                                         |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `theme`, `tui`                                                | Browser appearance and layout. These switches apply to the terminal only.                                                   |
| `thinking`                                                    | Per-session reasoning control in **会话工具** when Pi is active.                                                            |
| `permissionMode`                                              | Core default in **设置** and per-session selection in **会话工具**.                                                         |
| `sandboxEnabled`                                              | **设置**, **通用**. The effective host sandbox follows the deployment configuration.                                        |
| `autoCompact`                                                 | **设置**, **通用** for Pi. DSH manages its own context.                                                                     |
| `autoSummary`, `autoSummaryDelay`                             | **设置**, **通用**. The delay accepts 60 to 900 seconds.                                                                    |
| `steeringMode`, `followUpMode`                                | TUI queue delivery preferences. Web sends the user's chosen operation through Core and shows the available Pi queue counts. |
| `hideThinking`                                                | **会话工具**, **隐藏推理过程**. The preference is stored in this browser.                                                   |
| `quietStartup`, `fullscreenExitOutput`, `fullscreenScrollbar` | Terminal-only presentation options.                                                                                         |

## Acceptance checks

Run the Web HTTP contracts and the registry checks with `npx vitest run scripts/web-workflows.test.mjs src/delivery/tui/commands/registry.test.ts`. The workflow contracts use the Web's authenticated client against the real Core HTTP handler with a deterministic runtime.

For a live Pi and DSH smoke check, run the built `/web/` against each runtime with its own configured model. Validate ordinary chat, Supervisor handoff, Tickets, worker approval denial, subagent cancellation, stream reconnect, provider login, skill management, schedules, Memory, and MCP pairing. Verify the supported history operations on Pi and their availability reasons on DSH. Provider credentials and live model execution are outside the deterministic check.
