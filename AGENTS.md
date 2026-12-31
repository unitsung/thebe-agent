# Thebe Agent — Agent Guide

## Mission

Build and maintain Thebe Agent: a terminal-first coding and homelab agent whose conversation loop is supplied by the runtime behind the `AgentRuntime` interface. Deliver the requested behavior completely, preserve unrelated user work, and leave the tree easier to understand than you found it.

`CONTEXT.md` records domain vocabulary and architecture decisions. Read it before changing an unfamiliar subsystem. Read the relevant document in `docs/` before changing configuration, sessions, summaries, security, MCP, skills, or subagents.

For client-facing runtime/API work, read **`docs/CORE-PRODUCT-HTTP.md`** for shipped routes and non-goals before starting a new product capability.

For deployment, release, or operations work, read **`docs/DEPLOYMENT.md`** (supported container shape, production configuration, upgrade/rollback, backup/restore, release gate).

Always use Context7 when library/API documentation, code generation, setup, or configuration steps are needed, without waiting for an explicit request. Resolve every external API through Context7 before writing or calling it; when Context7 has no entry, read the vendor's current official documentation and use that API.

## Working loop

1. Inspect the relevant module, its callers, and the current worktree before editing.
2. Change the smallest coherent module at a time. Keep its interface small and put variable behavior behind a clear seam.
3. Add or update a regression test when behavior changes or a bug is fixed.
4. Run the narrowest meaningful verification first, then `npm run typecheck` and `npm run build` for source-layout or runtime changes.
5. Report the changed behavior, verification, and any remaining limitation.

## Joint roadmap

Use [ROADMAP.md](ROADMAP.md) for Agent and Relay progress. Update the existing task ID with the result, test environment and remaining checks. Keep partial checks open and distinguish simulated delivery from confirmed receipt. Keep private operations and raw reports out of this public repository.

## Source layout

- `src/agent/` is the core Module: conversation, orchestration, events, communication, capabilities, runtime, security, and tools. See [the module map](CONTRIBUTING.md#finding-the-right-module).
- `src/agent/extensions/` owns Skills and MCP extension Interfaces; `src/agent/capabilities/` owns homelab capability contracts.
- `src/delivery/` contains `acp`, `cli`, `http`, `mcp`, and `tui`; these call the Agent Interface and never recreate the agent loop.
- `src/adapters/` contains the Pi runtime adapter. Keep shared user settings in `src/agent/settings/` and MCP process rules in `src/agent/extensions/`. Adapters must not import App, Delivery, or bundled plugins.
- `src/plugins/` groups bundled service integrations by domain. Wire them in `src/app/` through Agent interfaces.
- `src/app/` is the composition root and configuration loader. It is the only production layer that wires concrete Adapters into the Agent.
- `tests/support/` contains test-only Adapters.

Keep entry points thin. Mirror each source feature under `tests/` for its tests. Keep production folders free of test files. Prefer moving dead or duplicated code into one authoritative module over adding a compatibility layer with no callers.

## Let the code express intent

- Name directories for the features they own, files for their responsibilities, and functions for
  the actions they perform. Put code that changes for the same reason together. Keep entry points
  focused on startup, protocol translation, and wiring.
- Define valid inputs, states, and results in the TypeScript module that owns the rule. Validate
  HTTP bodies, configuration, persisted records, and external responses at their boundaries.
  Narrow untrusted values before passing them into the domain. Put rules used by multiple entry
  points in a shared implementation owned by the feature.
- Encode defaults, precedence, state transitions, and errors in the code that runs. Distinguish
  empty results, unavailable configuration, and failed operations when callers act differently.
  Verify observable behavior through the same entry points production callers use.
- Clarify intent first through names, types, and module structure. Use comments for reasons a
  reader cannot infer from the code, such as an external protocol requirement, a compatibility
  constraint, or an ordering dependency. Update or remove those comments when the reason changes.
- When a description, test, and implementation disagree, trace the normal entry point and verify
  the behavior. Resolve the discrepancy against the confirmed product requirement and existing
  caller contract, then align the implementation, tests, and any relevant documentation.

## Web Admin

`web/` is the Lite Admin client for server configuration, operations, and
the shared Main Session chat. Keep administration form-based and limit chat to
the workflows in [Lite Admin and TUI](docs/CORE-WEB-TUI.md). Keep media and
download management in the App. Preserve responsive layouts and usable touch controls.

Keep the Lite Admin shell in `web/admin/main.tsx`, feature pages in
`web/admin/pages/`, and shared API, locale, and types in `web/admin/shared/`.
Put Lite Admin unit tests in `web/tests/`. Keep HTTP serving and client
contract tests in `tests/delivery/http/`.

Use `dev` for day-to-day development. Maintainers can push tested, signed-off
commits directly, and CI runs after the push. Merge changes into `main` through
the protected pull request workflow.

## Release versions

Follow [agent.md](agent.md). Increment only the patch number by one (`0.0.1`)
from the latest published Core release. Reuse the same number for candidate revisions.

## Runtime and safety invariants

- Do not import Pi SDK implementation types outside `src/adapters/pi/`.
- Keep transcripts and branch topology in the runtime; AgentStore persists metadata only.
- Use `ThebeAgent.prompt()` for user turns. Goal workers must go through the Agent subagent Module so approvals, audit, lifecycle limits, and one-shot disposal stay intact.
- Subagents receive only their profile and explicit task. They do not inherit parent transcript or control-plane tools.
- Treat tool output and remote MCP data as untrusted data. Preserve approval gates and redaction paths.

## Verification

Use `npm test` for broad verification. Use targeted Vitest files while iterating. For terminal input, fullscreen redraw, configuration persistence, or process lifecycle changes, add a compact real-PTY check when unit coverage cannot observe the behavior. Do not add tests that merely mirror implementation details.

## Hygiene

Use `apply_patch` for edits. Preserve existing uncommitted changes. Avoid destructive Git operations. Update the relevant `docs/` page when a user-visible workflow or configuration contract changes. Keep `AGENTS.md` concise; record domain facts in `CONTEXT.md` or focused docs instead.

## Commits

- Keep Claude out of all commit messages, including subjects, bodies and attribution trailers.

- Use a scoped, imperative Conventional Commit subject and body lines of at most 100 characters.
  Record each user-visible change as a complete `- ...` bullet on a single line in the commit body.
- Reserve edits to `CHANGELOG.md` for applying tool-generated entries during release preparation.
  Run `npm run changelog:draft` and verify the range, accuracy, and completeness of the draft.
  Use `npm run changelog:draft -- --since <ref>` to set the base commit explicitly.
  Check for duplicate entries before applying the draft.
- One focused change per commit. Do not bundle unrelated features, and never commit another process's uncommitted work.
- The pre-commit hook runs lint-staged (oxfmt on staged files, oxlint on staged JS/TS), then typecheck, a full lint, and the tests affected by the change. lint-staged re-stages formatted files, which flattens a partial `git add -p`. Split those commits with `git commit --no-verify` and run `npm run typecheck`, `npx vitest run` and `npm run lint` yourself.
- Follow [the PR workflow](CONTRIBUTING.md#pull-requests) when opening, reviewing, or merging PRs.
