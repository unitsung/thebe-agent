# Lite Admin and TUI

### Web sign-in and phone access

Open `/web/` on a trusted connection and check the server address under the heading.
On a fresh installation, use **Account** with username `admin`. Read the initial
password on the server from `$THEBE_CONFIG_DIR/web-initial-password` (by default
`~/.thebe/web-initial-password`, or `deploy/data/config/web-initial-password` on
the Compose host). The startup log lists the path as `THEBE_WEB_INITIAL_PASSWORD_FILE`.

Choose a different password of at least 15 characters and confirm it. Core issues
a Web session only after the change succeeds. It saves a password verifier and
deletes the initial password file. Restarting Core preserves existing accounts.

If the file is missing or you forgot your password, choose **Access key** and use
the shared owner key. In **Overview**, select **Set up Web account** or
**Reset Web account**. Rotating the owner key invalidates the account until reset.
The Web session lasts up to eight hours in page memory. Signing out, restarting
Core or resetting the account ends the corresponding session.

Open the page at an address the phone can reach, then select **Show pairing QR**.
On iOS go to **Settings → Assistant → Thebe Agent → Connection settings →
Scan to pair**. Check the address and confirm. Each code works once, expires
after two minutes and replaces the previous code. The phone gets its own
full-access device key. Revoke it on Overview if the phone is lost. Signing out
of Web Admin or disconnecting the phone locally does not revoke a paired device.
Notification pairing is separate.

Use HTTPS on shared networks. Plain HTTP exposes passwords, session credentials,
pairing codes and device keys to observers. Restrict HTTP to a trusted private LAN.

The public Web client at `/web/` is the Lite Admin for operating a Core server.
It uses the authenticated `/v1` API and keeps the access token in the current
page session. The page exposes these sections:

- **Overview** shows Core version, runtime and system status, redacted security
  diagnostics, source and push warnings, maintenance controls and graceful restart.
  Confirm maintenance to pause writes before a backup, then end maintenance to resume.
- **Usage** shows recorded tokens, metered runs, cache hit rate and estimated USD
  cost for today or the last 7 or 30 UTC days. Select a day in the chart to inspect
  uncached input, output, cache reads and writes. The model table covers the whole
  selected period. Refresh to include newly finished runs.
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

In the terminal, `/usage` shows the same cross-session totals alongside the
current session details. The history starts when metering is installed. A run
counts once if the runtime reports new tokens, even if it includes multiple
model calls. The total includes cache reads and writes. Cache hit rate divides
cache reads by all input tokens, including cache writes. Missing prices do not
contribute to the estimate. The separate background budget still excludes chat
and cache reads. See the [usage API](CORE-PRODUCT-HTTP.md#model-usage).

For startup and deployment, follow [DEPLOYMENT.md](DEPLOYMENT.md). `npm start`
builds the server and Lite Admin assets before launching Core, so the Web page
matches the checked-out branch.
