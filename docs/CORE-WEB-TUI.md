# Core Web and TUI controls

Open Core's `/admin/` and connect with the Core token. In **聊天**, use **会话工具** to browse branches, inspect usage and the latest summary, manage conversation history, or send a message while a turn runs. Ordinary prompts and delegation use the same Core session and approval rules as the TUI.

## Delegate a Ticket

1. Open **工单** and select **在主会话委派**.
2. In the Main Session, describe the work to delegate and how to verify the outcome.
3. Review any delegation approval in the conversation. Open **工单** to see the Assignment, current progress, pending approvals, Attention, and Reports.
4. Open **查看详情** when the Ticket needs an answer or a decision. The page refreshes open Ticket details and retries after connection failures.

**直接创建** is the explicit HTTP delegation form. If the response is lost, re-submit the same task and title in the open form to reuse its request key.

## Run a subagent

1. Open **子代理** and choose an existing parent session and a profile.
2. Enter the task and select **启动**.
3. Open a run to read its log and result. When Core emits a pending approval for the parent, open the parent conversation or the notification center to decide it.
4. Select **取消运行** while the subagent is queued or running. Core retains the run and its terminal result.

The log reconnects with a fresh snapshot for the same run. The current run replaces the previous snapshot, so reconnecting does not duplicate log entries. A subagent gets its selected profile and explicit task. Core still controls isolation, permissions, and concurrency.

## Command checklist

Canonical names and aliases match the [TUI command registry](../src/delivery/tui/commands/registry.ts). Web actions take effect through the browser controls in this table.

| TUI command and aliases                                       | Web action or owner                                                                                                                                         |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `help`                                                        | This checklist and the relevant app's control labels. The slash-command palette belongs to the TUI.                                                         |
| `new`                                                         | **聊天**, create a new conversation.                                                                                                                        |
| `resume`, `sessions`, `continue`                              | **聊天**, select a saved session.                                                                                                                           |
| `model`, `models`, `mo`                                       | **聊天**, select a model. Core supplies its runtime's model list.                                                                                           |
| `agents`, `agent`                                             | **工单** and **子代理** show the two work types.                                                                                                            |
| `thinking`                                                    | **会话工具**, select the current session's reasoning level. The DSH adapter does not expose per-session reasoning levels.                                   |
| `goal`                                                        | Delegate in the Main Session and read the Ticket in **工单**.                                                                                               |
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

For a live Pi and DSH smoke check, run the built `/admin/` against each runtime with its own configured model. Validate ordinary chat, Tickets, worker approval denial, subagent cancellation, stream reconnect, provider login, skill management, schedules, Memory, and MCP pairing. Verify the supported history operations on Pi and their availability reasons on DSH. Provider credentials and live model execution are outside the deterministic check.
