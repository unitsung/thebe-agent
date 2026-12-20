# Lite Admin and TUI

### Web sign-in and phone access

Open `/web/` on a trusted connection, check the server address under the heading,
and select **Access key** above the sign-in fields. Sign in once
with the shared owner key. On Overview select **Set up Web account**, choose a
username and a password of at least 15 characters, and save. Use the password
manager in your browser under **Account** for subsequent sign-ins. The password verifier is stored
in the Core configuration directory. The Web credential stays in page memory
for up to eight hours. Signing out, restarting Core or resetting the account ends
the corresponding session. To recover access use the shared owner key and
**Reset Web account**. Rotating that key invalidates the account until reset.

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
