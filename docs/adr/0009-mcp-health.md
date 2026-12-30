# Discover configured MCP tools and enforce operator denials

Accepted 2026-12-30.

## Discovery and health

Lite Admin refreshes the existing MCP server and tool inventories. Core
reads configured files and opted-in presets. It never searches the network.
Opening a connection can start a configured stdio process. New registrations
remain disabled until an operator enables them.

Use the existing machine check for a single enabled server. The Pi MCP
client lists tools without invoking them. Record elapsed milliseconds
and completion time for both successful and failed attempts. An online
server may offer zero available tools. Keep the full count and preview
at most 40 IDs. An authentication error, outage or protocol failure
produces a status and actionable guidance. Keep raw transport errors,
headers, URL credentials and query strings out of the check response.

Keep this snapshot in memory, keyed by the configured connection and tool
policy. Refreshing the inventory reads the last check. Rechecking contacts
the selected service again. Disabled servers have no active check.

## Tool controls

The server PATCH accepts either `{"enabled":true}` or
`{"tool":"publish.note","toolEnabled":false}`. The latter denies a single
original tool name. Save the names in `mcpServerStates[].disabledTools`
independently of the server's enabled override. Operators can restore
a tool even when the server is offline. Restoring removes the denial and
leaves the existing trust and approval rules in force.

The registry filters discovery and checks the denial before dispatch,
including after asynchronous discovery. Pi hides disabled tools when
loading its catalog. A live call guard also checks Pi's normalized and
hashed aliases, including calls inside code mode and approvals already
in progress. A denial cannot recall a call the server has already received.

## Verification

Run these suites for stdio discovery, health metadata, active-session
enforcement, API validation, redaction and persistence across a restart.

```sh
npx vitest run tests/plugins/integrations/mcp/registry.test.ts \
  tests/app/instances/machines.test.ts tests/adapters/pi/session/pi-session.test.ts \
  tests/delivery/http/routes/extensions/extensions.test.ts
```
