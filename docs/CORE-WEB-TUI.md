# Web and TUI

### Web sign-in and phone access

Open `/web/` on a trusted connection and check the server in the browser address bar.
Switch between **Account** and **Access key** with the two buttons above the form.
Changing methods clears the previous credentials. Field errors appear on blur and on submission.
On a fresh installation, use **Account** with username `admin`. Read the initial
password on the server from `$THEBE_CONFIG_DIR/web-initial-password` (by default
`~/.thebe/web-initial-password`, or `deploy/data/config/web-initial-password` on
the Compose host). The startup log lists the path as `THEBE_WEB_INITIAL_PASSWORD_FILE`.

Choose a different password of at least 8 characters and confirm it. Core issues
a Web session only after the change succeeds. It saves a password verifier and
deletes the initial password file. Restarting Core preserves existing accounts.

After this change, the setup guide opens automatically. Check storage in **System
settings**, connect and test a model under **Providers & models**, then optionally
pair a phone. A model test may incur charges. Skip the guide or reopen it from
the question mark in the header. Setup stores the step number, never form data.

**System settings** also shows effective server directories, connection security
and access key guidance. Container paths refer to the container filesystem.
Review mounted volumes before moving files. Changing startup paths requires a
restart and does not migrate existing files.

Open **System settings → Web account → Change password** and enter your current
password, then enter the new password twice. This signs out every Web session.

If the file is missing or you forgot your password, choose **Access key** and use
the shared owner key. In **System settings**, select **Set up Web account** or
**Reset Web account**. Rotating the owner key invalidates the account until reset.
The account session lasts up to eight hours. Refreshing the tab restores the
current section after Core verifies the session. The tab keeps its short-lived
session token and section in sessionStorage, scoped to the API origin.
Passwords and manually entered owner keys stay in memory. With tab storage
disabled, refreshing requires signing in again. The server keeps only the
session token digest and expiry with the account verifier. Restarting Core
preserves the remaining lifetime. Signing out, resetting the account or
rotating the owner key invalidates the corresponding session.

Open the page at an address the phone can reach. In **App push**,
select the QR icon in the phone connection card header to connect the phone to Thebe Agent.
On iOS go to **Settings → Assistant → Thebe Agent → Connection settings →
Scan to pair**. Check the address and confirm. Each code works once, expires
after two minutes and replaces the previous code. The phone gets its own
full-access device key. Revoke it under App push if the phone is lost. Signing out
of Thebe Web or disconnecting the phone locally does not revoke a paired device.
Notification pairing is separate.

Use HTTPS on shared networks. Plain HTTP exposes passwords, session credentials,
pairing codes and device keys to observers. Restrict HTTP to a trusted private LAN.

Open Thebe Web at `/web/` to manage a Core server.
It uses the authenticated `/v1` API. Choose system, light or dark appearance
on the sign-in page or in the header. The browser remembers this choice.
Use the grouped sidebar on desktop or the menu on mobile. The mobile drawer
footer holds appearance, language and sign-out controls. Escape closes the drawer.
On phones, long dialogs scroll inside the frame so confirmation buttons stay
reachable. Skill, MCP, ACP, schedule and audit rows group details with actions
when space is limited. Look beside the page title for actions such as refresh, add, export and settings.
On narrow screens the arrows on task, MCP and host tabs reveal more views.
Open a page directly
with a fragment such as `/web/#/chat`. Back and forward switch pages.
Press Ctrl+K or ⌘K to find a page in Chinese or English or search conversation
titles, ticket titles and ticket IDs. Use the arrow keys and Enter to open a result. Starred pages and recent
visits appear first. Conversation titles stay out of browser storage.
After Core verifies access, navigation and chat can open while the server
finishes loading optional device and extension lists.
On Operations, use the pencil on a summary to edit it in a drawer.
Cancel discards the draft. Failed saves leave the editor open for corrections.
Account settings, phone pairing and connector codes open in separate dialogs.

- **Overview** shows seven days of estimated spending and metered runs, the
  month-to-date estimate and the five latest audit events with outcomes
  across the last 50 retained records. Switch the line chart between cost and runs.
  Days with only unpriced runs leave gaps in the cost line. It also shows the token
  split, Core version, runtime and system status, redacted security
  diagnostics and a link to **Maintenance & backup**.
- **Maintenance & backup** checks Core health, storage and isolation. Confirm pause,
  resume, idle session cleanup or restart separately. Pausing limits some business
  writes. Background jobs can still write. Stop all writers for a [Compose backup
  or restore](DEPLOYMENT.md) or [directory migration](DIRECTORY-MIGRATION.md).
  Web previews the move and generates host commands. After restarting, verify the
  active paths with the migration receipt. The restart monitor requires a changed
  instance ID and a successful health and system status read. If it times out,
  check the host supervisor and retry the checks. This never repeats the restart.
- **Chat** pins the main conversation shared with the App. Use **New chat** to
  start a separate conversation with its own model, approval requests and
  history. Search titles in the conversation sidebar or open it as a drawer on
  smaller screens. Independent chats require the Core chat threads capability.
  If this disappears, Web blocks sending to that chat. If its model becomes
  unavailable, select another explicitly. Drafts and files survive navigation
  in the current login. Reloading or signing out clears them. If delivery is
  uncertain, check the transcript before resending. Web never retries the POST
  automatically.

  Use the conversation menu to rename, pin, archive, restore or permanently
  delete an independent chat. Fork copies an existing conversation into a
  separate chat. Clear screen only hides messages locally. Restore them or
  export the visible messages to Markdown. Edit and regenerate put text into
  your draft for review. Reattach any files before sending.

  During an interactive turn type a short text message and choose **Steer now**
  or **Queue follow-up** explicitly. Another device can observe the turn or
  interrupt it after confirmation. Core checks the turn ID before acting.

  The thread shows the latest 50 user and assistant text messages.
  Select a suggested question to edit it, quote a reply, or type `/` to find
  an enabled skill. Enter sends on desktop. Shift+Enter adds a line. On touch
  devices Enter inserts a newline. Ctrl+Enter or ⌘Enter sends.
  Recognized background instructions and responses are collapsed. Expand
  them to inspect the text. They are excluded from regeneration and Markdown
  export. A pasted copy of an entire historical batch can also be collapsed.
  The main conversation shows live text and tool activity when the session log
  is available. Scroll up to pause automatic scrolling and use the down arrow
  to return to the latest message. Stop interrupts your active turn in that
  conversation. Open tool steps to see observed activity and timing. Messages
  support tables, math and highlighted code. Copy a full
  reply or a single code block using its copy button. **Chat history** searches that conversation
  and loads earlier messages.
  When Core requests approval, check the tool name and redacted argument summary.
  For Mediary orders, verify the title, TMDB ID and movie or entire season scope.
  Check the destination drive in the approval. Mediary chooses the release.
  Movie publication also shows the year and authorizes new STRM and NFO
  files plus a refresh of the configured Emby folder. A resume approval
  continues from the saved receipt and cannot start a transfer.
  For episode repairs, check the title, season and episode against the preview in chat.
  An additional version has a separate approval label. Check the destination, file and
  size in the preview. Approving adds one version and keeps existing sources and subtitles.
  When the request also includes Chinese subtitles from another edition, the
  Agent checks the new source after indexing. Approve the separate SRT request
  to add one file. Declining it keeps the video and existing subtitles intact.
  Choose **Allow once**, **Decline**, or **Review later**. Deferring leaves the original
  deadline in place. Web checks the pending request again before submitting a decision.
  Check the Agent reply for the execution result. Approval alone cannot establish success.
  Suggested replies under the latest answer append text to your draft. Review
  it before sending. Selecting a suggestion never authorizes a tool or runs a skill.
  Model preview and other sessions do not share this dialog.
  To check whether Core has a service, ask which tools are available for that
  service in this workspace. The Agent can check the exact service name across
  active and discoverable tools without reading paired App settings. A configured
  connection with no visible tools may need a reload or permission review.
  No match can also mean a different connection name. Ask for a live read to
  check connectivity. A tool listing alone cannot establish service health.
  To connect a new HTTP MCP service, give the main
  conversation its name and endpoint ending in `/mcp`. Manual asks for each new connection. Auto reviews the exact endpoint
  with the current model and asks if unsure. Full Access skips the prompt.
  Review the normalized
  address before approving. The decision applies once. Declining or letting the
  request expire leaves the service unregistered. Opening Chat again checks
  for a pending connection. Core checks tool discovery after approval and
  disables a failed registration. Use a fresh Code Mode session for new tools.
  Configure authenticated headers privately outside chat. The main conversation can use
  enabled MCP services with explicit Code Mode exposure. An interactive turn can check
  Emby or Jellyfin and return an episode reference for the App. Web shows the
  title, episode number and source for Emby and OpenList episode cards. It also
  shows the recording, artist and album for a matched Navidrome song. Open the
  same conversation in Thebe to play using the App's connection.
  Changing the model in **Main conversation** updates
  the shared selection. **Model preview** uses an independent selection and a
  fresh in-memory session without tools, installed packages or Agent memory.
  Its replies stay out of the shared conversation. Preview accepts UTF-8 text
  files up to 12 KiB each, with a 24 KiB limit for the combined prompt.
  Use **@** to insert a ticket, expert or schedule ID into the draft.
  The model receives the visible reference when you send. Selecting it does
  not run a tool. Open **Chat usage and timing** for reported context use,
  token counts and available timing and cost information.
  In regular chats, attach, paste or drop up to eight files. UTF-8 text, code
  and JSON are supported. PNG, JPEG, GIF and WebP require an image-capable
  model. Keep each file below 2 MB and the encoded request within 10 MiB.
  Models with thinking controls also offer a thinking level. Core validates
  the selected level. Remove secrets before sending files to the provider.
  Regular chat content may be retained in conversation history.

- **Providers & models** accepts an API key for a built-in provider or a custom
  endpoint. Search the Pi catalog by name or ID. **Custom provider** opens a
  separate draft. Select an API format, fetch models or add IDs manually.
  Test a selected ID before saving. Same-name models show their full IDs.
  Leave the key blank to keep
  an existing custom key. Changing the host, port or protocol requires a new key.
  **Test model** sends a short billable request outside chat. **Set as main model**
  selects the model for the shared Agent conversation without starting a turn.
  The App's direct connection keeps its own settings.
  If a gateway no longer recognizes a saved model, refresh its model list and
  test an ID returned by that gateway. Existing aliases remain configured.
  After a timeout, check the operation's receipt before requesting another write.
- **ACP** shows sessions created by ACP clients using this Agent's storage.
  Copy the stdio configuration. Expand **Workspace path** to set an environment
  fallback if the local Agent has no configured workspace. The client working
  directory must resolve to the Agent workspace. Artifact reads use the separate
  output root (default `.thebe/outputs`) and leave missing folders untouched.
  The client launches an installed `thebe-acp` locally.
- **Usage** shows recorded tokens, metered runs, cache hit rate and estimated USD
  cost for today or the last 7 or 30 days. Select a day in the chart to inspect
  uncached input, output, cache reads and writes. The model table covers the whole
  selected period. Compare providers with the previous period, configure
  fallback prices per million tokens with the pencil beside each model for future runs and set
  monthly USD alerts. Hover over K, M or B token values for exact counts. Unpriced
  runs are flagged. Budget alerts do not pause work. The terminal `/usage`
  command also shows the budget status.
- **Operations** edits the daily background token limit (zero pauses automatic work),
  alert ratios in (0, 1], Eval mode and rules, agent defaults and permissions.
  Full access is session-only. The TUI asks before enabling it for the current session.
  System settings show the execution environment, shell file and network scope, and
  missing dependencies. Container mount and egress restrictions require operator verification.
  In **Eval policy**, choose **Chat model** for boolean answers from a general
  model or **Decision model** for probabilities. Enter `provider/model` and
  save to enable optional [rule comparisons](CORE-PRODUCT-HTTP.md#optional-classifier-comparisons).
  Clear it and save to disable. **Compare recent decisions** reads the latest
  200 Decisions and filters by the saved classifier and mode. It shows unavailable
  counts, mean elapsed time for completed comparisons, and missed and extra
  matches per current rule relative to the original assessment.
  Bypassing permissions requires confirmation. Use **Models** to change providers.
- **Audit** filters read-only records by token identity, method and result. Use Next and
  Previous to page through matches. Select a method here or in Overview to
  inspect timing, source, response size, redaction status and the recorded summary.
- **My Agent** shows active work, pending requests, upcoming jobs and today's,
  this week's and this month's background token use. Edit the name and avatar displayed in chat, and set
  the preferred reply language. Review the model, owner instructions and evaluation
  mode here. Set daily, weekly and monthly limits in one dialog; a blank weekly or
  monthly limit is unlimited, any spent limit pauses background work, and a
  limit of zero pauses it. Interactive
  chat stays available. To resume, set an explicit positive allowance.
- **Task center** groups tickets, workers, background jobs, schedules and
  inspections. Select a task for its source, recorded progress and available
  actions. The drawer header contains refresh and, when available, links to
  the conversation, related ticket and pending approvals. Creating a ticket starts work and can use model credits. Closing
  the drawer or the page leaves background work running. After a lost
  response, refresh and look for the original record before creating more work.
- **Skills → Subagents** lists local subagents and their runs. Create a read-only
  subagent, select tools and a model, and set a turn limit or token budget.
  On phones, editor actions stay at the bottom while you scroll. The list icon
  in a run receipt opens Task center. Review any requested write access. A child remains subject to the parent's
  permissions.
- **Long-term memory** separates saved preferences and notes from temporary
  context. Use the tabs below the title to switch views. Refresh and add entries
  from the title bar. Check the source and remaining space. Reopen a changed entry before
  editing it again. Existing context may persist in a running conversation.
- **Needs attention** reads pending diagnosis approvals, runtime permissions,
  MCP writes, suggested decisions and tickets needing attention. Open a row
  to recheck its current state. Related requests retain their own approvals.
  An unavailable source leaves other results visible. Access-denied sources
  contribute no counts, previews or links. Review the target and confirm the
  decision. The inbox checks the item again before submission. Permission
  approval applies once. Return to the chat or task for its execution result.
  Container actions report verification separately. If a response is missing,
  inspect the actual state before acting again. The inbox never retries a write.
- **Schedules** separates ordinary jobs from read-only inspections. Each list
  can be refreshed after an error. Select a configured instance, save and
  use **Run now** to check it. Manual checks can create tickets and send
  alerts without a model. Open inspection details for coverage, findings,
  recent audit timestamps and the linked ticket. Expand **Incident history**
  to review diagnoses and possible shared causes. Select **Request restart
  approval** or **Request start approval** on a qualifying container, confirm
  **Send request**, then review it on your device. A successful write triggers
  an automatic recheck. **Refresh history** shows the result. Use **Recheck
  incident** for a fresh inspection. Open **Operations reports** from the title bar for daily or
  weekly totals, prior comparisons, a seven-period trend and a JSON export. To repair a quarantined
  check, refresh connections, edit and save the binding, run it, then resume.
- **Skills** imports, edits, enables, disables, and removes editable skills.
  Open **Thebe skill templates** from the title bar to review bundled instructions for
  media libraries, episode repair, music or photos. Existing names are skipped.
  Saving adds a disabled skill. Enable it separately after reviewing its tools.
  An import does not install software, configure service access or grant permissions.
  Built-in skills can be disabled. Their files stay read-only. The Recommended,
  Popular, This week and New tabs rank skills.sh. Search there and confirm the
  source before adding one. Review imported instructions before enabling.
  **Expert templates** previews Octop experts and roles and adds the ones you
  choose as skills.
- **Pi plugins** lists installed and built-in plugins, plus recommended, popular,
  rising and latest packages from the pi.dev directory (first page of each). Open
  a plugin name for details and links. Confirm the source before installation
  because plugins can run code on the Agent host.
- **MCP** separates servers, checks, available tools and disabled tools into
  searchable paginated tabs. Open **Add MCP server** to register a server.
  The available tools tab lists
  tool names and permission metadata. Discover configured services and check
  latency without invoking tools. Disable individual tools or restore their
  original approval requirements.
- **Notifications** places refresh, defaults and add in the page header.
  Use the plus icon to add a target in a drawer. Telegram and SMTP
  server credentials have their own dialog and apply to the entire channel.
  You can add a disabled target, send one immediate test,
  and enable delivery after checking receipt. On a single trusted origin,
  **Track the next test** records authorized receiver reports and signed-in
  link opens separately from manual confirmation. Select **Daily report** or
  **Weekly report** in **Edit target** to subscribe to completed periods.
  Clear the checkboxes to unsubscribe. You can also replace the server
  credentials shared by all SMTP or Telegram targets. The page shows pending,
  failed and unknown deliveries per target. Match the eight-character
  reference in the received message before selecting **Confirm receipt**.
  **Retry test** sends a new test. **Retry delivery** brings a queued
  retry forward when available. Filter **Delivery history** by target
  and choose **Export JSON** to download all matching retained records
  without identifiers or message content. See [channel setup](configuration.en.md#multi-channel-notifications).
  For **WeChat ClawBot**, select an existing channel or scan the sign-in QR code.
  Send ClawBot a text from the scanning account before testing. This creates
  an IM channel without granting access to the Main Session.
- In **App push**, match the short registration ID when names repeat.
  Each row shows the latest test, alert and retained failure.
  Open **Delivery history** with the history icon beside the summary and select an event to inspect up to 20 recent
  attempts. A storage warning means a restart may lose unsaved changes.
  Check the quiet-hours release time and skipped events before retrying.
  Choose **Export JSON** to download `push-history.json` for this device.
  The file covers every retained page and includes the available attempts.
  It omits identifiers, names, tokens, message text and raw errors.
  Review timestamps before sharing the file. If the export fails, check
  the storage warning and retry from the same page.
- **App push** lists authorized phones separately from push registrations. The
  notification QR code lasts five minutes and requires HTTPS on Thebe Web,
  API and pairing relay. With separate ports the code identifies the API.
  Pending registrations do not count as paired push devices. You can revoke
  phone access or push delivery independently and test delivery when available.
  **Test push** follows the queued event and shows APNs acceptance, retry,
  failure or uncertainty. Confirm receipt on the phone. Enable Ticket alerts
  separately on each paired device. You can still turn them off during a
  Relay outage. A pending revocation stops local pushes immediately and waits
  for remote confirmation.
- **Connectors** issues OAuth pairing codes and reviews or revokes connector
  grants.

Beyond the media center, Thebe Web does not provide
general service-operation screens. Use the TUI, HTTP API, MCP, or a separate
client for those workflows. The TUI command registry is documented in
[`../src/delivery/tui/commands/registry.ts`](../src/delivery/tui/commands/registry.ts).

In the terminal, `/usage` shows the same cross-session totals alongside the
current session details. The history starts when metering is installed. A run
counts once per model with new usage, even if the model answers several times
in a single prompt. The total includes cache reads and writes. Cache hit rate divides
cache reads by all input tokens, including cache writes. Missing prices do not
contribute to the estimate. The separate background budget still excludes chat
and cache reads. See the [usage API](CORE-PRODUCT-HTTP.md#model-usage).

When Pi reports provider activity, `/usage` also shows the live session's HTTP
response count, errors, rate limits and last status. HTTP 429 counts as both
an error and a rate limit. First text measures the wait for visible text
after a turn starts. A provider can omit HTTP events. These counters reset
when the session closes. They exclude headers and message content.

For startup and deployment, follow [DEPLOYMENT.md](DEPLOYMENT.md). `npm start`
builds the server and Web assets before launching Core, so the Web page
matches the checked-out branch.

### Automation and notifications

**Events & rules** uses the active policy and revision. Select an event and optional
exact target, review the instructions and try a sample. The dry run checks conditions
without dispatching work. Open the linked task or pending item to review live activity.
In **Schedules**, preview upcoming times before saving. Automatic budget limits and
manual dispatch have different effects. Confirm manual runs separately.

**Notifications** lets you preview routing and adjust defaults for priorities, quiet
hours and summaries. A routing preview never delivers. Review the target before
confirming a real test. A stale adapter or settings revision requires another review.
The service remembers up to 4,096 recent guarded test IDs in this process. Check
delivery history before retrying an uncertain result. Complete WeChat ClawBot pairing
only from the current QR session and never publish a pairing PIN.

### Media center

The media center finds films, series and music with the services Core already
has configured. A source appears only when its service is configured.

- **Movies & TV** searches 巡影 first, with posters and the tracked library, and
  orders a movie or season there. It also adds titles through Seerr, Radarr or
  Sonarr, sends Prowlarr releases to qBittorrent or aria2, and saves CloudSaver
  shares to a 115 or Quark folder. Quark cannot save to the root folder.
- **Music** searches SQMusic by platform for songs or albums and queues the
  chosen quality. Albums over 60 songs are refused.
- **Download tasks** shows engine status, queue controls and recent SQMusic
  tasks.

Every write needs confirmation. Check the service before repeating an
unconfirmed request. 巡影 posters are fetched through Core. Results carry no
server links.

### Connections and storage

**System settings** has **Services** and **Storage** tabs for integration and
file storage configuration. **Services** can scan the local network and prefill
a found address; save it after adding any credentials. Environment-managed
credentials remain read-only.

### Usage and activity

Usage days follow the server's local calendar (`TZ` in containers) and timestamps
show in the browser's local time. Select tokens, runs or estimated spend for the daily
trend. A spike marks at least twice the median of the previous seven days with
usage in the selected range, with at least three active days for comparison.
A fully unpriced day leaves a gap in the cost line. The CSV exports exact counts,
known USD, missing and fallback price coverage. Filter to one dimension before
adding rows. A run can count under a session, a task, an expert and a rule.

Core groups by pseudonymous identifiers. The main conversation and built-in
expert aliases are recognizable. Each dimension shows the first 50 groups by
cost then tokens. Other includes historical, ambiguous and overflow records.
Attribution cannot recover individual IDs for historical usage.

In **Audit**, filter by method, identity, session and outcome. Switch to
**Operation receipts** for retained results and verification. The view uses the
most recent 100 matching receipts. Each export covers the displayed page of
metadata only and omits raw payloads. Review identifiers before sharing.
