# Lite Admin and TUI

The public Web client at `/web/` is the Lite Admin for operating a Core server.
It uses the authenticated `/v1` API and keeps the access token in the current
page session. The page exposes these sections:

- **Overview** shows Core version, runtime and system status, redacted security
  diagnostics, source and push warnings, maintenance controls and graceful restart.
  Confirm maintenance to pause writes before a backup, then end maintenance to resume.
- **Operations** edits the daily background token limit (zero pauses automatic work),
  alert ratios in (0, 1], Eval mode and rules, agent defaults, permissions and runtime.
  Bypassing permissions requires confirmation. An environment override takes precedence
  over the saved runtime.
- **Audit** filters read-only records by token identity, method and result. Use Next and
  Previous to page through matches.
- **Schedules** creates and edits scheduled jobs, pauses or resumes them, runs
  them immediately, and removes them.
- **Skills** imports, edits, enables, disables, and removes editable skills.
  Built-in skills can be disabled. Their files stay read-only.
- **MCP** adds and manages remote MCP servers, checks connections, and lists
  tool names and permission metadata. The page does not run tools.
- **App push** creates a five-minute pairing QR code when Core and its pairing
  relay use HTTPS, tests paired devices when Core offers test delivery, and
  requests device revocation.
- **Connectors** issues OAuth pairing codes and reviews or revokes connector
  grants.

The Lite Admin does not provide chat, session history, media, downloads, or
general service-operation screens. Use the TUI, HTTP API, MCP, or a separate
client for those workflows. The TUI command registry is documented in
[`../src/delivery/tui/commands/registry.ts`](../src/delivery/tui/commands/registry.ts).

For startup and deployment, follow [DEPLOYMENT.md](DEPLOYMENT.md). `npm start`
builds the server and Lite Admin assets before launching Core, so the Web page
matches the checked-out branch.
