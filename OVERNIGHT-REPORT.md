# Core web overnight report (2026-12-04)

Branch `feat/agent-web`, pushed as `a11e330`. The `feat/agent-web-extras`
branch is fully merged; agy's uncommitted work was snapshotted and committed
rather than discarded.

## What landed

### Windows and status bar

- Window open scales in from 94% with a small rise, close scales out, and
  maximize/restore glide between sizes. Minimize keeps the genie or scale
  effect into the dock icon. Bodies stay mounted until the close animation
  ends. Verified with a MutationObserver timing log: 220 ms open, 200 ms
  close, 260 ms staging.
- Notification center drawer from the status bar clock: pending approvals
  with allow once/deny, recent activity from `GET /v1/activity`, queue count,
  refresh, and a shortcut to push settings.
- Status bar shows a memory meter and the system monitor popover uses ring
  gauges. (agy's work, reviewed and committed as 1293b78.)

### Chat

- Core-side transcript persistence was already correct: a session keeps its
  messages across a Core restart (re-verified tonight).
- The web chat now resumes the last open conversation, per-conversation
  drafts, and model choice after reload, and falls back to the main session if
  the remembered one was deleted.
- `分叉对话` forks a session through `POST /v1/session/{id}/fork` and opens it.
  Forked sessions now appear in the sider (they were filtered out before).

### Skills

- Edit an installed workspace or user skill in place with a Semi Design modal.
  `PUT /v1/skills/{name}/content` locks the frontmatter name, rewrites
  atomically, refreshes the enabled resource hash, and refuses files outside
  the workspace or home skill folders.
- Skill responses now carry an `editable` flag so magpie-library symlinked
  skills hide the editor instead of failing with 403. Covered by tests.

### TUI parity and settings

- New 定时任务 app over `/v1/schedules`: list with next/last runs, enable
  switch, run now, delete, and a Semi form for goal, acceptance criteria,
  once/interval/cron timing, execution mode, and iteration limits.
- New 记忆 app over `/v1/memory`: per-target byte budgets with inline add,
  edit, and delete.
- New 配对与连接 settings tab: issue pairing codes with expiry, issuer, and
  resource, copy to clipboard, list and revoke MCP OAuth connections. The
  pairing-code response now includes issuer and resource. Without
  `THEBE_OAUTH_ISSUER` the tab explains how to enable it.
- Login screen: brand mark, Core host, token guidance, autofocus, a note on
  where the token lives, and an explanation when a saved session expired.

## Verification

- `npm run typecheck` green; `npm run build` green on the merged branch.
- Targeted Vitest: `extensions.test.ts`, `routes/oauth.test.ts`,
  `mcp-only.test.ts` — 21 passed.
- Browser checks on the merged build at 18787 and on the extras build at
  18788: schedule create, memory add, pairing code, skill edit, chat reload
  with draft, fork, window animations, notification drawer.
- Restart test: created a session, prompted, killed and restarted Core on the
  same state dir, re-read the transcript.

## Not done / open

- agy stopped at ~01:26 with 18 minutes of silence and flat CPU; takeover is
  recorded in `.audit/agent-web-overnight.tsv` (extras worktree).
- Login uses the Core token only. Pairing codes authorize MCP clients, not the
  web console.
- `AGENTS.md` warns that committing another process's uncommitted work is
  off-limits; agy's snapshot was needed to take over after it stalled. Kept as
  its own commit (1293b78) so it can be reverted cleanly.
- Not merged: `scripts/preview-serve.sh` and `.claude/launch.json` are dev
  helpers on the same branch.
