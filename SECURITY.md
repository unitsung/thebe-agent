# Security Policy

## Supported versions

Development happens on `dev` and releases are cut from `main`. 0.1.0 is the
first release; only the latest release and `dev` receive security fixes. Keep the `/data` directory when you
move to a newer version.

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

Use GitHub's private vulnerability reporting for this repository: open the
**Security** tab and choose **Report a vulnerability**. Include the commit you are running, a description, and a minimal reproduction
if you can.

## Deployment security model

Thebe Agent (Thebe Core) is designed to run on your own hardware:

- **Access.** Protected routes require a valid credential in `X-Thebe-Token`
  or `Authorization: Bearer`. The Web shell and API docs are public on the main
  listener. `POST /v1/access/login` verifies a username and password.
  `POST /v1/access/redeem` verifies a one-time phone code.
- **Owner key.** Even in production, Core checks `THEBE_TOKEN` first, then
  `$THEBE_CONFIG_DIR/token`. If neither supplies a key, Core generates one,
  prints it and tries to save it with mode `0600`. Restrict startup logs.
  Verify the saved file and authenticated `GET /v1/health`. Setting
  `THEBE_TOKEN` does not revoke an existing file token. Both can authorize
  API requests. Protect backups of `.env` and `/data`, including
  IM credentials in `/data/store/im/im-secrets.json` under Compose.
- **Network.** Compose publishes the API on `127.0.0.1:8787` by default.
  Use TLS for remote access. Binding to `0.0.0.0` inside the container does
  not require an extra Host entry. Loopback, private IPs, `.local` and
  `.ts.net` are trusted. Add other names to `THEBE_ALLOWED_HOSTS`.
- **One container boundary.** Run Core in its container with a read-only root,
  no capabilities, `no-new-privileges`, and only `/data` plus
  `THEBE_WORKSPACE_DIR` writable. Core file tools use the workspace as their
  authorization boundary; a runtime process can still see the mounted `/data`
  tree.
- **Runtime sandbox boundary.** Pi on a host uses the pinned Anthropic sandbox
  for file and host network policy. Check `GET /v1/system/isolation` for
  the effective mode and any warnings. Container deployments rely on
  container isolation and do not restrict outbound traffic by default.
- **Approval by default.** Permission mode defaults to `manual` (ask each time);
  shell commands are risk-graded before they run, tool output and MCP data are
  treated as untrusted, and secrets are redacted. An append-only audit log
  (`audit.jsonl` in the agent store) records each call's method, a hash of its
  parameters, and the result.
- **Shared token.** The shared token, `THEBE_TOKEN`, and a device token made
  with `thebe token create` and no `--scope` grant full access to the API.
  Anyone holding one can read the audit log, change settings, approve pending
  permissions, and run any tool the permission mode allows. Treat it like a
  password. For an agent that only needs `/mcp`, make a token with
  `--scope mcp:read` or `--scope mcp:write`: it is refused on every other route. Deletes that cannot be
  undone (a download with its files, a playlist, an HTTP `DELETE` to a service) need the separate
  `--scope mcp:irreversible`; a `mcp:write` token is refused them at once.
- **Writes over `/mcp` are on by default.** An agent connected over `/mcp` can
  restart containers, edit playlists and use a provider's write tools. Set
  `THEBE_MCP_WRITES=off` to make `/mcp` read-only, or
  `THEBE_MCP_WRITES=approval` to hold each write until a person approves it
  through `/v1/mcp-approvals`. Only a full-access token can decide; a token
  limited to `/mcp` cannot approve its own request. Every write is audited.
- **Opting out of safety.** `bypassPermissions` lifts the command guard, the
  sandbox and approval for one session. Graphical clients and the TUI ask before turning it
  on; the HTTP API accepts it from any token holder.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for operational security guidance
and [docs/SANDBOX.md](docs/SANDBOX.md) for the current sandbox matrix and open
gaps.
