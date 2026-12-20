# Contributing to Thebe Agent

Thanks for helping improve Thebe Agent (formerly Thebe Core). This repository is the server. The Apple
app is a separate project and is not part of the work accepted here.

This guide covers the local workflow for a change. The architecture and coding
rules live in [AGENTS.md](AGENTS.md) and [CONTEXT.md](CONTEXT.md).

## Prerequisites

- Node `^24.22.3` or `>=26.13.1` (npm is bundled). No external services are required to build or run
  the test suite.

## Setup

```bash
npm ci
cp .env.example .env
```

`THEBE_WORKSPACE_DIR` is required to start the Core process; it never falls back
to the process working directory.

## Finding the right module

- Start in `src/app/create.ts` for dependency wiring. Configuration, service
  setup, instance management, channels and runtime helpers have their own directories.
- Start in `src/agent/create.ts` for the Agent Interface. Within `src/agent/`,
  use `conversation/` for prompts, sessions, summaries, and memory,
  `events/` for Source ingestion and Eval, and `orchestration/` for Tickets,
  Executors, subagents, schedules, and the watchdog.
- Keep two-way IM, write-back channels, and notifications in separate modules
  under `communication/`. Use `activity/` for the feed and artifacts,
  `observability/` for metrics and usage, and `capabilities/` for homelab
  operations, inspections, diagnosis, and the download pipeline.
- The Pi adapter lives in `src/adapters/pi/`. Keep its SDK behind the Agent-owned
  `src/agent/runtime/` interface. Put bundled integrations
  under `src/plugins/` by domain. Keep their configuration and wiring
  in `src/app/`.
- Mirror source paths under `tests/` for Vitest suites. Shared test helpers
  live under `tests/support/` and Web suites under `web/tests/`.
- Trace HTTP requests from `src/delivery/http/handler.ts` through `router.ts`
  to the appropriate feature under `routes/`. Mirror route tests under `tests/delivery/http/routes/`.
  Update the matching operations and schemas under `openapi/` when a contract changes.
- Start in `web/admin/main.tsx` for navigation. Place feature code in its
  directory under `web/admin/pages/` and shared client code under `web/admin/shared/`.

## Checks

Run the narrowest check that covers your change while iterating, then the full
gate before opening a pull request:

```bash
npm run typecheck                # tsc --noEmit
npm run lint                     # oxlint
npm run format                   # oxfmt, writes in place
npm test                         # vitest run
bash scripts/check-release.sh    # typecheck + lint + build + tests + live smoke test
```

`scripts/check-release.sh` is the local release gate. Use
`bash scripts/check-release.sh --no-smoke` to skip the smoke test.

A Husky `pre-commit` hook runs lint-staged (oxfmt on staged files, oxlint on
staged JS/TS), then `tsc`, `oxlint` and the tests affected by the change. A `commit-msg` hook enforces
[Conventional Commits](https://www.conventionalcommits.org/) via commitlint
(`feat:`, `fix:`, `chore:`, `docs:`, …). Install both with `npm install` (the
`prepare` script wires `.husky/`).

Keep `Claude` out of commit subjects, bodies and trailers, including co-author
lines. Matching ignores case. The commit hook checks the proposed message.
The push hook checks the history of each outgoing ref, including merge commits.
Run `bash scripts/check-commit-messages.sh --ci` to check the history of HEAD as CI does.

## Pull requests

Maintainers can push tested, signed-off commits directly to `dev`. CI runs on
each push. Follow the pull request workflow below for contributions and for
changes entering `main`.

1. Fork the repository and branch from `dev`.
2. Make the smallest coherent change, keeping the Agent interface thin and
   variable behavior behind a clear seam.
3. Add or update a regression test when behavior changes or a bug is fixed.
4. Update the focused `docs/` page when a user-visible workflow or configuration
   contract changes.
5. Sign off every commit (see below).
6. Confirm `bash scripts/check-release.sh` passes, then open a pull request
   describing the changed behavior and the checks you ran.
7. For a ready PR targeting `main`, post `@codex review` in the PR conversation.
   Fix valid findings, explain with evidence why any other findings do not
   apply, and resolve the threads. After pushing changes, post `@codex review`
   again and wait for the required check on the current head. For PRs targeting
   `dev`, resolve any existing review threads and follow the branch's checks.
8. Merge after CI, DCO, required conversation resolution, and every check
   required by the target branch pass on the current head.

For comment-only review, keep automatic review off in the repository's
[Codex Code Review settings](https://chatgpt.com/codex/cloud/settings/code-review).

Preserve unrelated work in the tree. Avoid destructive Git operations and broad
refactors that are not part of the change.

## Conventions

- TypeScript, ESM, Node 24 or newer within the supported engine range. Keep imports inside their layer: delivery code calls
  the Agent interface and never recreates the agent loop.
- Treat tool output and remote MCP data as untrusted; preserve approval gates and
  redaction paths.
- Keep `AGENTS.md` concise; record domain facts in `CONTEXT.md` or focused docs.

## Developer Certificate of Origin

Every commit in a pull request must carry a `Signed-off-by` line, which states that you wrote the
change or have the right to submit it under this project's license
([developercertificate.org](https://developercertificate.org/)). Add it with:

```bash
git commit -s            # new commits
git commit --amend -s    # the last commit
git rebase --signoff dev  # every commit of your branch
```

The sign-off uses your Git `user.name` and `user.email`. CI runs `scripts/check-dco.sh` on pull
requests and fails when a commit has none. There is no separate CLA.

## License

By contributing you agree that your contributions are licensed under the
[Apache-2.0 License](LICENSE).
