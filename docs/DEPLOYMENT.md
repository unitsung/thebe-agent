# Core deployment and operator runbook

Status: supported path for a self-hosted Thebe Agent (Core).
Shape: **one container** that runs `node dist/serve.js` against a mounted data
directory. A host service is
possible for development, but the container is the supported release shape.

> 首次启动前，确认容器内的 `node` 用户可写入宿主机的 `data` 和工作区。
> 从 v0.1.2 升级前，先导出需要的 DSH 对话，备份 `data` 和 `.env`，
> 另存工作区。移除环境变量和配置文件中的 DSH 选择，详见第 7、8 节。

## 1. Quick start (container)

For a local dev build, build the source with `docker compose build` in
`deploy/`. Leave `THEBE_IMAGE` unset and use separate data and workspace
directories. Verify the version returned by `/v1/health`. Keep the previous
image and a stopped backup of the data for rollback. The published image
examples below refer to the last stable release.

For a new installation, use the [v0.2.1 checkout](https://github.com/unitsung/thebe-agent/tree/v0.2.1).
Prepare the bind mounts before starting Compose. See §1.2 for NAS permissions.

For narrowly scoped Emby gap repair, see the optional [episode connector](EPISODE-REPAIR.md).
Run it on a private network with only the selected season mounted.

Optional [Mediary](MEDIARY.md) and [Cue](CUE.md) bridges run as stdio
processes under Node. The image includes the scripts under `/app/scripts`.
In Thebe Web open **Skills → Thebe skill templates → Find and organize episodes**.
Review and save `media-acquire`, then enable it. Configure the desired MCP
servers separately. Keep provider tokens out of the image. The [OpenList read
gateway](MEDIARY.md) is included at `/app/scripts/openlist-mcp-gateway.mjs`.

```bash
cd deploy
umask 077
cp .env.example .env
mkdir -p data workspace
```

After checking both mounts, select the published image in `.env` and start it.
For a local build, skip this block and follow §1.1.

```bash
echo 'THEBE_IMAGE=ghcr.io/unitsung/thebe-agent:0.2.1' >> .env
docker compose pull
docker compose up -d --no-build
docker compose ps  # wait for the health check to report healthy
```

Open `http://127.0.0.1:8787/web/` on the host. For the first login, see the
[Web account instructions](CORE-WEB-TUI.md). The default mounts are

```text
deploy/data      → /data      config.json, runtime data, session metadata, outputs
$THEBE_WORKSPACE → /workspace the Core file-tool boundary
```

Back up `data` and `.env` together. Back up workspace files separately.

### 1.1 Development builds

Release images are published manually. Build from the checked-out
branch with `docker compose up -d --build`. Leave `THEBE_IMAGE` unset in
`deploy/.env` to use the default local image name.

### 1.2 NAS notes

- **Architecture.** Build on the target NAS or build for its architecture with Docker Buildx.
  The Dockerfile supports `linux/amd64` and `linux/arm64`.
- **Mount permissions.** The image sets ownership at build time. Bind mounts
  hide those directories and keep their host permissions. Before first start,
  check the NAS user mapping and grant the container's `node` user write access
  to both `./data` and the workspace (default `./workspace`). The image uses
  UID and GID `1000`. Verify the mapped IDs or ACLs on the host. Restrict
  access to the data directory and never mount the Docker socket.
- **Exposure.** Publish the port on loopback only; reach Core over Tailscale or a
  reverse proxy (§4), never directly over the LAN or internet.
- **Skills.** Web offers templates for library lookup, episode acquisition,
  Navidrome and Immich. Importing writes a disabled copy under
  `/workspace/.thebe/skills`. The workspace must be writable. An upgrade
  preserves the installed copy. You can also install skills under a persistent
  `HOME` (`/data/home`). See the configuration guide's Skills section.

## 2. Reproducible install, build, and start

| What    | Pin                                                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Node    | `^24.24.0` or `>=26.15.0` (package `engines`); the Dockerfile pins `node:24.24.0-bookworm-slim` plus its manifest-list digest |
| Install | `npm ci`; runtime images add `--omit=dev`                                                                                     |

To move a build between development hosts, run `npm run pack:core` from an
installed checkout. It writes `build/thebe-core-<version>.tar.gz` with the
server, Web and lockfile. Run `npm run check:pack` to verify a fresh
production install with smoke checks and `npm audit --omit=dev`. The audit uses `registry.npmjs.org` because
some registry mirrors lack an audit endpoint.

Extract the archive into a clean directory on the target host. Install there
so npm applies Core's overrides and selects the native packages for that host.
The package manifest is readable after extraction. For the older 0.2.0
archive, extract `thebe-core/app/package.json` with `tar -xOzf` into that
path if the original file has mode `000`.

```bash
tar -xzf thebe-core-0.2.1.tar.gz
cd thebe-core/app
npm ci --omit=dev
mkdir -p "$HOME/thebe-workspace"
THEBE_WORKSPACE_DIR="$HOME/thebe-workspace" npm start
```

The archive starts the prebuilt server. If `config.json` already sets
`workspacePath`, that path takes precedence over `THEBE_WORKSPACE_DIR`.
Installing Core as a dependency
would ignore its root overrides. The checkout blocks `npm pack`
for this reason.

Run the release check from the checkout.

```bash
bash scripts/check-release.sh              # typecheck + lint + build + tests + smoke
bash scripts/check-release.sh --no-smoke   # typecheck + lint + build + tests only

# equivalently, by hand:
node_modules/.bin/tsc --noEmit
node_modules/.bin/oxlint
npm run build
node_modules/.bin/vitest run
node scripts/smoke.mjs
```

Start without a container (development, or a host service on a machine you
already harden). `npm start` builds the server and Web assets before it
launches, so `dist/` matches the checked-out branch. `npm run start:build` is an
alias for the same command:

```bash
THEBE_WORKSPACE_DIR=/path/to/work \
  npm start
```

`dist/serve.js` prints `THEBE_LISTEN <url>`. Even in production, Core checks
`THEBE_TOKEN`, then `$THEBE_CONFIG_DIR/token`. If neither supplies a token,
Core generates one, prints it and tries to save it with mode `0600`. Restrict
access to startup logs. Verify the saved file and authenticated `GET /v1/health`.
Startup precedence does not revoke an existing file token. API requests
can still use that token when `THEBE_TOKEN` is set.

To publish to Docker Hub, configure the repository Actions secrets
`DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` with write access to the target
repository. Run **Publish container image** on a version tag from `main` and
set `dockerhub_image` to `namespace/repository` without a registry or tag.
This publishes both `v0.2.1` and `0.2.1` for tag `v0.2.1`, plus minor,
major, short SHA and `latest` tags for Linux amd64 and arm64. Leave the field empty to publish to GHCR only.

### 2.1 Build the container image on this host

For both registries, `.github/workflows/publish-image.yml` checks the tag against
the package, lockfile and release manifest. Before registry login it loads each
Linux target separately, checks the platform, commit and version, then runs
the Pi, Core, Web, notification and inspection checks without external network
access. To reproduce one target from a clean checkout, run:

```bash
platform=linux/amd64   # or linux/arm64 on an ARM host or a configured cross-builder
revision=$(git rev-parse HEAD)
version=$(node -p 'require("./package.json").version')
docker buildx build --load --platform "$platform" --build-arg VCS_REF="$revision" -t thebe-core:local .
bash scripts/check-release-image.sh thebe-core:local "$platform" "$revision" "$version"
```

BuildKit is required (the Dockerfile mounts a cache); Docker 23+ and Compose v2
enable it by default. This never pushes. The Dockerfile writes `VCS_REF` to
`/app/REVISION` and the OCI revision label. Unstamped developer builds report
`unknown` and cannot pass the release image check.

## 3. Production configuration

| Variable                                                                           | Required                 | Meaning                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV=production`                                                              | set by Compose           | Production mode. The token lookup order is the same as in development.                                                                                                                                              |
| `THEBE_TOKEN`                                                                      | no                       | Shared key. If unset, Core reads the token file or generates a key as described in §2.                                                                                                                              |
| `THEBE_RUNTIME`                                                                    | no                       | Only `pi` is supported. Remove any obsolete runtime setting before upgrading.                                                                                                                                       |
| `THEBE_HOST`                                                                       | container: `0.0.0.0`     | Bind address; default `127.0.0.1`                                                                                                                                                                                   |
| `THEBE_MCP_PORT` / `THEBE_MCP_HOST`                                                | no (off)                 | A second listener for `/mcp` and, when OAuth is enabled, its public protocol endpoints (`/v1`, `/openapi.json`, `/docs` answer `404`). Expose this one, not `THEBE_PORT`; `THEBE_MCP_HOST` defaults to `THEBE_HOST` |
| `THEBE_PORT`                                                                       | no (8787)                | Bind port                                                                                                                                                                                                           |
| `THEBE_WEB_PORT`                                                                   | no (off)                 | A dedicated listener where `/` opens the browser shell and API routes are forwarded on the same origin. `npm run start:lan` enables it on 8789 so the API and the Web UI use separate ports                         |
| `THEBE_ALLOWED_HOSTS`                                                              | no                       | Extra Host-header names. Loopback, private addresses, `.local`, and Tailscale `.ts.net` names are trusted automatically; `*` accepts any Host (disables the DNS-rebinding check)                                    |
| `THEBE_WORKSPACE_DIR`                                                              | container: `/workspace`  | Used when `config.json` has no nonempty `workspacePath`. File access still follows the approval policy.                                                                                                             |
| `THEBE_FIRST_RESPONSE_TIMEOUT_MS`                                                  | no (300000)              | Wait 1–2147483647 ms for first text, thinking, tool or compaction event. Invalid values use the default. After progress the separate 60-second idle timeout applies.                                                |
| `THEBE_CONFIG_DIR`, `THEBE_AGENT_DIR`, `THEBE_AGENT_STORE_DIR`, `THEBE_OUTPUT_DIR` | container: under `/data` | Durable state locations                                                                                                                                                                                             |
| `THEBE_OAUTH_ISSUER`                                                               | no (OAuth off)           | Stable public origin of the embedded authorization server, with no path. Enables OAuth; HTTPS is required except on loopback                                                                                        |
| `THEBE_MCP_RESOURCE_URL`                                                           | no (`${issuer}/mcp`)     | Public OAuth resource identifier; its path must be exactly `/mcp`, and it must use HTTPS outside loopback                                                                                                           |
| `THEBE_OAUTH_CLIENTS`, `THEBE_OAUTH_CLIENTS_FILE`                                  | until a client exists    | Inline JSON or a file of pre-registered clients. The default file is `$THEBE_CONFIG_DIR/oauth-clients.json`; a relative custom path is resolved there                                                               |
| `THEBE_OAUTH_DYNAMIC_REGISTRATION` / `THEBE_OAUTH_REGISTRATION_TOKEN`              | no                       | Dynamic Client Registration is off unless the first is true. The optional registration token becomes its initial access token                                                                                       |
| `THEBE_OAUTH_PAIRING_TTL_SECONDS`                                                  | no (300)                 | Lifetime of a one-time pairing code, constrained to 60–900 seconds                                                                                                                                                  |
| Service credentials                                                                | per service              | Inspect `serviceSources` in `GET /v1/settings/integrations`. Saved settings take precedence over environment fallbacks.                                                                                             |

Request contract (verified by `scripts/smoke.mjs`):

```text
/docs, /openapi.json, /swagger   readable without the token
/web/ and its static assets   readable on the main listener, on an allowed host
/v1/access/login and /v1/access/redeem   password and pairing code respectively
protected management routes      401 without X-Thebe-Token (or Authorization: Bearer)
mutating routes                  403 when the Host header is not allowlisted
```

For separate ports, publish both container ports on the intended interface and
set `THEBE_WEB_PORT=8789` and `THEBE_WEB_ORIGIN=https://nas.example.com:8789`.
Use the exact browser origin without a trailing slash. The API uses the same
scheme and host on `THEBE_PORT` (default 8787). Terminate TLS for both listeners
when using HTTPS. The Web listener serves the UI only, the API listener omits
the Web interface, and phone pairing uses the API address. Allow the browser host
in `THEBE_ALLOWED_HOSTS` if it is outside the trusted local names.

With only `THEBE_WEB_PORT` set, a second listener on that port redirects `/` to the
browser shell, serves `/web/` assets, and forwards every other path to the same
Agent API, so the shell connects to `http://<host>:<WEB_PORT>/web/`.

Open `/web/` on the main Agent listener (or the bare `THEBE_WEB_PORT` origin) and sign in as `admin`.
On first startup, read `deploy/data/config/web-initial-password` on the Compose host and
[change the initial password](CORE-WEB-TUI.md). Existing accounts stay in place.
Use the shared owner key under **Access key** for recovery.
The tab saves account sessions in `sessionStorage` for up to eight hours.
On reload, Core verifies the session before restoring access. A manually
entered owner key stays in memory. Sign out on shared devices.

1. To connect a phone, open **Overview** and choose **Show pairing QR**.
   The phone exchanges the single-use code at the API address within two
   minutes. For separate ports, use the API port. Revoke phone access in
   **Overview**.
2. For optional push, keep the App connected to the same Agent. On the HTTPS
   console, open **App push** and create a five-minute invitation. Use HTTPS
   for the API and Relay too. Check the Agent fingerprint in the App and allow
   notifications. Revoke push separately in **App push**. Restarting Core
   invalidates unused codes and invitations.

Secret handling:

- `deploy/.env` and `.env.local` stay out of git; `chmod 600` them.
- Set `THEBE_LOAD_ENV_LOCAL=0` in the process environment to skip automatic
  loading of `.env.local`. The release checks use this setting so a developer's
  service credentials cannot override their isolated receivers.
- The image never bakes credentials in; pass them as environment variables or a
  mounted env file.
- Credential PUT/POST routes must never be reachable unauthenticated over
  plaintext LAN/public traffic. Keep the published port on loopback and use one
  of the TLS paths below.

### 3.1 Push notifications: registration here, delivery by a relay

Self-hosting needs no Relay or Apple credentials. Use the built-in notification
channels directly. For official push, set `THEBE_PUSH_RELAY_URL` to the HTTPS
Relay address and `THEBE_PUSH_RELAY_PAIRING=required`. A URL alone selects
legacy registration and omits the proofs required by the official Relay.

The App needs notification permission and an eligible build on a device that
supports App Attest. It obtains a Relay challenge and a signed Agent proof via
`POST /v1/push/pairing-proof`. The Relay checks both proofs on registration.
When migrating, preserve device state and `push-signing-key.pem`, update the
Agent and App, then enroll each device again. Keep the public Host header
when proxying the HTTPS console.

Check which features the deployed Relay supports before enabling them.

| Go Relay capabilities | Approval reminders | Test push, opted-in Ticket alerts and Agent-initiated revocation |
| --------------------- | ------------------ | ---------------------------------------------------------------- |
| Approval-only         | Yes                | No                                                               |
| Extended              | Yes                | Yes                                                              |

Core reports the deployed features at `GET /v1/push/identity`. With required
pairing, Core checks capabilities before tests and Ticket opt-ins. An older
approval-only Relay can continue handling approvals. A `503` from a test means
the feature is unavailable. A `202` means the event entered the queue. Check
its ID in **App push** and confirm display on the phone. Revocation stops
local delivery immediately. Core retries pending remote revocations after
restart when the Relay supports them.

Notices go through a durable outbox kept next to the device state
(`push-outbox.json`), so eligible notices survive relay outages and Core restarts.
The notices for one Ticket to one device are sent in order, one at a time, each
with a signed sequence number (`seq`) and the Ticket id the client can sort by.
If the relay cannot be reached, the head notice is retried with back-off from 5
to 300 seconds and the ones behind it wait. Before each attempt, Core checks that
an approval is still pending and less than 30 minutes old. If the relay answers with a transient error (usually APNs
refused the notice), the head is recorded as dropped after three attempts and
the queue moves on. A permanent refusal (bad signature, unknown device,
malformed event) drops it at once. The reason for each drop is recorded and
`GET /v1/health` shows `push.pending`, `push.consecutiveFailures`,
`push.dropped`, and the latest failure or drop.

During delivery maintenance, the Relay returns `503 delivery_paused`. Core
keeps eligible events without spending the transient failure budget, waits
5–300 seconds between checks and paces delivery by device after a pause.
An uncertain result stays unknown across retries until acceptance is confirmed.
Check the receiving device before requesting another test.

In `GET /v1/health`, inspect `push.storage` before a restart. On a write
failure, restore free space or write permissions. Wait for `state: saved` and
`unsavedChanges: 0`. A restart can lose unsaved changes. A corrupt outbox
may be isolated as `push-outbox.json.corrupt-<id>`. Preserve that file for
recovery. For an unreadable or unsupported file, stop Core, back up the data
and fix the read error or use a compatible build before restarting. Keep
`quiet-held.json` and `quiet-skipped.json` in the backup with the outbox.

Retries keep the event ID in the payload. For approvals, the Go Relay
deduplicates by device and approval ID for 24 hours. It uses the hex-encoded
SHA-256 hash of the approval ID as `apns-collapse-id`. The deprecated Node
relay used the event ID instead.

### 3.2 Background Sources, Eval, and the Goal Watchdog

A nonempty `THEBE_SOURCES` list overrides both `sources.containerHealth` and
`sources.downloadCompleted` in `config.json`. Restart after changing settings.
Check subscriptions, rules, mode and background budget first. Evaluation can
use model tokens and automatic mode can start a Ticket. This example enables
both Sources.

```bash
export THEBE_SOURCES=container-health,download-completed
```

See [Event sources and Eval](configuration.en.md#event-sources-and-eval) for
file settings, environment overrides and provider requirements. After startup,
check `GET /v1/health` and alert on Sources that remain `failing`. Core retries
a failed read on the next interval while the other Sources continue to run.

Eval uses `THEBE_EVAL_MAX_PER_HOUR` (default 60, `0` for no limit) for its model
questions. Provider failures, unusable replies, and the hourly limit are kept as
`Decision.outcome: "unavailable"` rather than a silent no. Core sends one
Activity push for an assessment outage and does not send another until a later
assessment succeeds.

The Watchdog is configured in `config.json`; every value is milliseconds:

```json
{
  "watchdog": {
    "intervalMs": 60000,
    "goalFirstMs": 1800000,
    "goalSecondMs": 3600000,
    "workerFirstMs": 600000,
    "workerSecondMs": 600000
  }
}
```

Defaults give a Goal one read-only status check after 30 minutes without semantic
progress and pause it into `person / stalled` after 60. An inactive worker or
reviewer is cancelled and retried once after 10 minutes; another 10 minutes
without activity pauses the Goal. Every intervention writes an audit method
under `watchdog.*`, and the latest state survives on the Goal as `watchdog`.
These actions never expand its Mandate or inject work into a running worker.

### 3.3 Multi-channel notifications

In a dev source build, configure targets in **Notifications**. A test sends
immediately. Use an authorized destination and check it before enabling
regular delivery. `node scripts/smoke-notifications.mjs` starts its own
Core and eight HTTP fixtures on loopback with temporary credentials.
After building, run `node scripts/smoke-notification-inboxes.mjs` on a
Unix host with `ntfy`, `mailpit` and `openssl` on the path. It starts
isolated local servers with a temporary certificate and checks the actual
inboxes for both SMTP TLS modes, Unicode text, recipients and alert links.
This check uses no external account.

Core's notification outbox sends owner events to every configured target; device
push stays a separate transport. Every notification transport runs in Core:
webhook, Slack, Discord, Telegram, Teams, Google Chat, Mattermost, ntfy, Bark,
Feishu, DingTalk, WeCom, SMTP, Pushover, Gotify, Matrix, Nextcloud Talk, Signal,
WhatsApp, LINE, Zalo Bot, Twilio, BlueBubbles, Synology Chat, Twitch, IRC and
Apprise. A local install stores adapter credentials in
`{configDir}/notification-config.json`, edited with TUI `/notifications`;
containers may use the environment variables as a fallback. Target addresses
stay in the owner-only settings file. No external agent gateway or sidecar is
required.

Unsupported services use the generic webhook or Apprise target.

See [Multi-channel notifications](configuration.en.md#multi-channel-notifications)
for the address fields and environment variables.

## 4. Network exposure and client connections

Pick one TLS path; all three keep Core on loopback and never expose the token in
plaintext off-host:

```bash
# a) Tailscale Serve (recommended for a personal tailnet)
tailscale serve --bg --https=443 http://127.0.0.1:8787
#    → https://<machine>.<tailnet>.ts.net   ; .ts.net names are trusted automatically

# b) Tailscale Funnel (public HTTPS; still token-gated) — only if you need it
tailscale funnel --bg 443 http://127.0.0.1:8787

# c) Reverse proxy on the host (nginx/Caddy) terminating TLS
#    proxy_pass http://127.0.0.1:8787;  add the public name to THEBE_ALLOWED_HOSTS
```

Concrete reverse-proxy configs (both must preserve the `Host` header, and neither
may buffer the stream, or SSE log endpoints break):

`/etc/caddy/Caddyfile`:

```caddyfile
thebe.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name thebe.example.com;
    ssl_certificate     /etc/ssl/thebe.crt;
    ssl_certificate_key /etc/ssl/thebe.key;
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;              # required: Core checks the Host header
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;                      # keep SSE streams live
        proxy_read_timeout 3600s;
    }
}
```

Rules:

- Loopback, private-network addresses, `.local`, and `.ts.net` host names are
  trusted automatically. Add any other untrusted API host names.
  `THEBE_ALLOWED_HOSTS=*` accepts any Host, but disables the DNS-rebinding Host
  check. Protected routes still require credentials. Mutating requests from
  an untrusted Host outside the allowlist get `403`.
- Do not publish `8787` on `0.0.0.0`, and do not put Core behind a proxy that
  strips the `Host` header.
- Point clients at the TLS endpoint and send a valid device key in an
  `X-Thebe-Token` header. Confirm `GET /v1/health` succeeds and `/docs` opens,
  then `GET /v1/activity` with the token.

### 4.1 Home network mode (no TLS)

Private-network hosts are trusted automatically and a client can use a plain `http://` address, so a
Core used only inside the home needs no certificate. Publish the port on the host's LAN address
only: set `THEBE_BIND=<LAN address>` in `deploy/.env` and `docker compose up -d`. Then point
clients at `http://<LAN address>:8787` with the token.

What this costs: the token crosses your network in plaintext, so anyone on it who captures a request
holds full access. Keep `THEBE_REMOTE_BASH` off and consider `THEBE_MCP_WRITES=off` unless you trust the network, never bind `0.0.0.0`,
and do not forward the port from your router. Use a TLS path above for anything beyond the home.

### 4.1.1 Gateway port for an agent on the internet

`deploy/docker-compose.yml` already maps host port 8788 (on loopback unless `THEBE_MCP_BIND` says otherwise), but
nothing listens on it until you set `THEBE_MCP_PORT=8788` in `deploy/.env`. The listener serves `/mcp`; when
OAuth is enabled it also serves the OAuth discovery, authorization, token, revocation, registration, and
interaction endpoints needed by a connector. A tunnel or reverse proxy pointed at it still cannot reach
`/v1`, `/openapi.json`, or `/docs`. Give each bearer-token agent its own scoped token (below) and watch
`GET /v1/audit?identity=<name>`.

### 4.1.2 OAuth for claude.ai and ChatGPT connectors

OAuth is off unless a stable public issuer is configured. Use the gateway with a trusted HTTPS certificate;
the issuer must be the exact public origin the connector reaches, without a path. `localhost` may use HTTP
for development.

```dotenv
THEBE_MCP_PORT=8788
THEBE_OAUTH_ISSUER=https://thebe.example.com
THEBE_MCP_RESOURCE_URL=https://thebe.example.com/mcp
```

`THEBE_MCP_RESOURCE_URL` is optional when it is the issuer followed by `/mcp`, but setting it explicitly makes
the resource contract visible. Do not point it at `/v1` or another path.

Pre-register each client in `$THEBE_CONFIG_DIR/oauth-clients.json`. In the container this is
`/data/config/oauth-clients.json`; keep it private and back it up with the rest of `/data`:

```json
{
  "clients": [
    {
      "clientId": "home-connector",
      "clientName": "Claude connector",
      "redirectUris": ["https://client.example/callback"],
      "scopes": ["mcp:read", "offline_access"]
    }
  ]
}
```

Use the exact redirect URI supplied by the connector. `clientSecret` is optional; when present Core uses
`client_secret_basic`, and without it the client is public and relies on PKCE. `scopes` defaults to
`["mcp:read", "offline_access"]`. Supported scopes are `mcp:read`, `mcp:write`, `mcp:irreversible`, and
`offline_access`. The authorization page can narrow the requested MCP scopes but cannot grant a scope that
the registered client does not contain.

The alternative variables are `THEBE_OAUTH_CLIENTS` (inline JSON using the same shape) and
`THEBE_OAUTH_CLIENTS_FILE` (a path, relative to the config directory unless absolute). If no client exists,
Core refuses to start instead of leaving a half-configured authorization server. Dynamic registration is
disabled by default. To enable it only when a connector cannot accept manual registration:

```dotenv
THEBE_OAUTH_DYNAMIC_REGISTRATION=true
THEBE_OAUTH_REGISTRATION_TOKEN=replace-with-a-long-random-value
```

When set, `THEBE_OAUTH_REGISTRATION_TOKEN` is required by `/oauth/register` as the initial access token.
Enabling dynamic registration without one lets anyone who reaches `/oauth/register` create a client, so use
it only behind deliberate network access controls.

Start the connector login with the shared/App token, then enter the returned one-time code on Core's
authorization page:

```bash
curl -fsS -X POST \
  -H "X-Thebe-Token: $THEBE_TOKEN" \
  http://127.0.0.1:8787/v1/oauth/pairing-code
```

The response contains `code` and `expiresAt`; the default lifetime is five minutes and the code works once.
The pairing API is available on the main App/API listener only. A scoped `/mcp` token gets
`403 token_scope`. A local TUI can issue the same code with `/pair` (aliases `/oauth` and `/connector`);
the App can also use the endpoint above.

The connector flow is Authorization Code + PKCE. Redirect URIs match exactly, the only accepted resource is
the configured `/mcp` URL, and access tokens are audience-bound PS256 JWTs valid for 15 minutes.
`offline_access` with `prompt=consent` yields a 30-day rotating refresh token/grant. A client can revoke its
refresh token at `/oauth/revoke`; revocation also invalidates the related access token on the next request.
The token endpoint is rate-limited, and the pairing interaction limits repeated attempts by request and by
remote address.

The App can inspect and revoke every connector grant from the main API listener with its full-access token:

```bash
curl -fsS -H "X-Thebe-Token: $THEBE_TOKEN" \
  http://127.0.0.1:8787/v1/oauth/connections
curl -fsS -X DELETE -H "X-Thebe-Token: $THEBE_TOKEN" \
  http://127.0.0.1:8787/v1/oauth/connections/GRANT_ID
```

The list reports the client name, scopes, timestamps, and whether a refresh token exists. Revocation removes
the grant and invalidates its access tokens, refresh tokens, and unredeemed authorization codes immediately.
That connector must authorize again. These management routes require the full-access token, refuse a scoped
`/mcp` token with `403 token_scope`, and remain unavailable through the internet-facing MCP port.
The local TUI provides the same management with `/connections` (alias `/grants`) and
`/connections revoke <grantId>`.

Core stores signing keys, provider state, and pairing-code hashes in `oauth-keys.json`, `oauth-state.json`,
and `oauth-pairing.json` under the config directory (modes `0600`). The key file is bound to the issuer.
Changing `THEBE_OAUTH_ISSUER` against an existing key file makes startup fail; choose the final issuer before
connecting clients and do not edit or rotate these files by hand.

### 4.2 Managing tokens

Give each device its own token, so a lost phone costs one `revoke`, not a new token on every device:

```bash
docker compose exec thebe-core node dist/token.js create "My iPhone"   # shown once; only a hash is kept
docker compose exec thebe-core node dist/token.js list                 # name, created, last used
docker compose exec thebe-core node dist/token.js revoke "My iPhone"   # that device only
```

An agent that connects over `/mcp` should have its own token, limited to `/mcp`:

```bash
docker compose exec thebe-core node dist/token.js create "Claude Code" --scope mcp:read    # read tools only
docker compose exec thebe-core node dist/token.js create "Home agent" --scope mcp:write    # read and write tools
docker compose exec thebe-core node dist/token.js create "Cleaner" --scope mcp:irreversible    # also deletes that cannot be undone
```

The agent sends it as `Authorization: Bearer <token>` (or `X-Thebe-Token`). A scoped token is refused
everywhere except `/mcp` (`403 token_scope`), so it cannot open a session, change settings or run an
action. A write tool called with a read-only token fails at once and says which scope to grant;
nothing waits for approval. Even `mcp:write` requires explicit host opt-in. Upgrades without `THEBE_MCP_WRITES` become read-only. Set `approval` for review or `on` to delegate consent to the client.

Every `/mcp` call is audited under the token's name: `GET /v1/audit?identity=Claude%20Code` lists what that agent
did and what it was refused (`result: "denied"`). A scoped token may make 120 calls a minute; past that a call fails
at once with `429 rate_limited` (`THEBE_MCP_RATE_LIMIT` changes it, `0` turns it off). To put the gateway on the
internet, set `THEBE_MCP_PORT=8788` and expose only that port (Tailscale Funnel, a tunnel or a reverse proxy):
it serves `/mcp` and, when configured, the OAuth protocol endpoints, while `/v1`, `/openapi.json` and
`/docs` cannot be reached through it.

A delete that cannot be undone needs `mcp:irreversible`, judged per call: `download_delete` with
`deleteFiles: true`, `navidrome_playlist_delete`, a service API call that sends an HTTP `DELETE` or sets a
delete-style flag such as `deleteFiles` or `purge`, and a provider tool its server marks destructive. A
`mcp:write` token is refused these at once (`403 mcp_irreversible_required`) with the command that grants the
scope. A token made without `--scope` keeps full access.

The shared token Core made on first start (or `THEBE_TOKEN`) keeps working next to the device tokens:

```bash
docker compose exec thebe-core node dist/token.js status   # where it comes from, when it changed
docker compose exec thebe-core node dist/token.js show     # print it
docker compose exec thebe-core node dist/token.js rotate   # replace it; the old one stops at once
docker compose exec thebe-core node dist/token.js revoke --all   # every device token, and close the shared one
```

Outside a container: `npm run token -- <command>` with the same `THEBE_CONFIG_DIR` as the running Core.
Device tokens live hashed in `{config}/tokens.json` (mode 0600) with last-use times in
`token-usage.json`; the server re-reads them as they change, so every command applies at once, with no
restart. If nothing is configured, nothing is accepted. A token set through `THEBE_TOKEN` belongs to
your environment: `rotate` and `revoke --all` leave it alone. A token made without `--scope`, the
shared token and `THEBE_TOKEN` have full access.

## 5. Process isolation boundary

The selected runtime and the Core process are different boundaries. The
container is the supported release boundary:

- `read_only: true` root filesystem, `cap_drop: ALL`,
  `no-new-privileges:true`, `/tmp` on tmpfs.
- Only `/data` and `/workspace` are writable. Core file tools use
  the configured workspace as their boundary (`/workspace` by default). A process started by the
  runtime can still see both mounts, so `/data` confidentiality depends on the
  container, OS account, approvals and the runtime sandbox.
- Leave `THEBE_SANDBOX` unset in the container. Core sees `/.dockerenv` or
  `/run/.containerenv` and does not start a second sandbox. The Pi
  runtime uses `@anthropic-ai/sandbox-runtime` by default on a host. See
  `docs/configuration.en.md`.
- `THEBE_FULL_ACCESS` is ignored. It does not start Core in bypass. Turn
  bypass on in the TUI or a graphical client; both ask first. That choice is the host
  default when saved from settings, so schedules and subagents follow it.
- Choosing the host-service path instead means you provide the dedicated user
  (no login shell, no sudo) and the filesystem permissions yourself.

Check what is actually in effect, on the host or in the container:

```bash
thebe doctor                              # the CLI prints the same report offline
# or, against a running deployment:
curl -s -H "X-Thebe-Token: $THEBE_TOKEN" http://127.0.0.1:8787/v1/system/isolation
```

The report shows `runtimeId` and `sandbox.mode` (`off` or `os`) and whether it is
**enforced**. Inside the container the mode stays `off` when the variable is
unset. `os` is the Pi host sandbox and is enforced only when its dependencies
are present. Core prints each warning about a relaxed layer as
a `SECURITY:` line at startup. `thebe doctor` also exits non-zero when the
workspace is missing or the selected Pi OS sandbox dependencies are absent. A
leftover `THEBE_SANDBOX` value other than `off` is ignored.

## 6. Health check and graceful shutdown

- Liveness: `GET /v1/health` with `X-Thebe-Token`. The compose healthcheck and
  the Dockerfile `HEALTHCHECK` poll it every 30s (30s start period).
- Readiness for clients: `GET /v1/system/status` once a token is configured.
- Shutdown: `SIGTERM` drains — the HTTP server stops accepting, in-flight
  requests finish, the agent quiesces, then the process exits `0`. A force-exit
  after 8s guards a stuck runtime, so allow ~10s in `docker stop -t 15`.

```bash
docker compose stop -t 15      # graceful
docker compose logs --tail=50 thebe-core
```

## 7. Upgrade and rollback

Run the following commands in `deploy/`. Before upgrading from v0.1.2,
export any DSH conversations you need. Save the running image under a rollback
tag, record its name and follow §8 to back up the matching data and configuration.
Keep the service stopped while changing settings.

1. Remove `THEBE_RUNTIME=dsh` from the environment and `.env`. Remove
   `"runtime": "dsh"` from `data/config/config.json` or set both selections to
   `pi`. An effective DSH selection prevents startup. Pi hides DSH transcripts
   on disk. Sending a message to a former DSH main chat starts a fresh Pi
   session under the same chat ID.
2. Remove calls to `PATCH /v1/runtime` and `POST /v1/plugins/dsh/toggle`.
   Configure a compatible provider to use DeepSeek models with Pi.
3. Set `THEBE_IMAGE=ghcr.io/unitsung/thebe-agent:0.2.1` in `.env`. Check for
   shell overrides. Supply the active owner key as `THEBE_TOKEN` in the
   verification shell. Compose does not export `.env` into that shell.

```bash
docker compose pull && docker compose up -d --no-build
docker compose ps
# Once healthy, expect version 0.2.1 and active runtime pi.
curl -fsS -H "X-Thebe-Token: $THEBE_TOKEN" http://127.0.0.1:8787/v1/health
curl -fsS -H "X-Thebe-Token: $THEBE_TOKEN" http://127.0.0.1:8787/v1/runtime
node ../scripts/smoke.mjs --base-url http://127.0.0.1:8787 --token "$THEBE_TOKEN"
```

For rollback, restore the matching backup in §8. Select the saved image in
`.env` before starting. Check its version and repeat the smoke test.

## 8. Backup and restore

Run each step in `deploy/`. Treat the backup as sensitive plaintext. It
contains `.env`, account and IM credentials, transcripts and OAuth state.
Limit access to the operator and keep the OAuth files together with their
original issuer settings.

### 8.1 Verified offline copy with the host CLI

Use the matching `thebe` CLI on the Compose host as the account that owns
the mapped files. Stop Core, local Thebe clients and other writers first.
Maintenance pause still permits writes. Current clients share a SQLite lock
in `data/.thebe-maintenance.sqlite`. Older processes and unrelated writers
can ignore it. Use a local filesystem with reliable locking and rename.

Create a fresh directory outside the checkout and the workspace. The CLI
copies `data/` and `.env` together. `--workspace` adds a separately checked
workspace tree. Replace the example path with the actual host mount source.
Omit the option to leave the workspace entirely out of the operation.

```bash
umask 077
workspace="$PWD/workspace"
parent=$(mktemp -d "$HOME/thebe-backup.XXXXXXXX") &&
  backup="$parent/core" &&
  docker compose stop -t 15 &&
  thebe backup create "$PWD" "$backup" --workspace "$workspace" &&
  thebe backup verify "$PWD" "$backup" &&
  printf '%s\n' "$backup"
```

The destination must be new. The CLI refuses links, special files and
overlapping trees. Keep a protected off-host copy. The SHA-256 checks
detect corruption. Only restore copies from a trusted source because a
person with write access could replace the manifest and files together.
Directories and executable files use mode 0700 and regular files use 0600.
Check the mapped UID and permissions before starting Core. For backup only,
run `docker compose start` and check health as in §6.

To restore, set `backup` to the saved directory. Supply `--workspace` only
to replace the named workspace with the saved workspace. The current
`data/`, `.env` and any selected workspace must exist. Reserve space for
a verified copy of the current files beside the backup and for staging on
each target filesystem.

```bash
docker compose stop -t 15 &&
  thebe backup verify "$PWD" "$backup" &&
  thebe backup restore "$PWD" "$backup" --confirm --workspace "$workspace"
```

Save the `previous` path in the JSON receipt. Restore verifies staged
contents before switching files and checks both generations during the
switch. It keeps the mount roots and lock in place. A failed switch attempts
to reverse its moves. If interrupted, keep Core stopped, inspect any
`.thebe-restore-*` directories and `.env.thebe-restore-*` staging files,
and preserve the verified previous directory. Check the restored image,
mounts and credentials before running `docker compose up -d --no-build`
and the health check. To roll back after a completed switch, repeat the
stopped restore with `backup` set to `previous` and the same workspace
selection. Keep both copies until verification succeeds.

### 8.2 Manual tar archive

Back up the workspace separately with this method.
Use a home directory outside the checkout. Each backup and each set of
previous files gets a new private directory under `$HOME` so Git cannot
stage these credentials from the checkout. Record the printed paths.

Run these commands in Bash. They use `-ef` to compare the home directory
and each of its parents with the checkout (`..`) by directory identity.
Before restoring, `gzip -t` checks the compressed archive for corruption.
If a check fails, resolve the problem before continuing.

```bash
umask 077
home=$(cd -P -- "$HOME" && pwd -P) &&
  [[ "$home" -ef "$HOME" ]] &&
  (
    dir=$home
    while :; do
      [[ -d "$dir" && -d .. && ! "$dir" -ef .. ]] || exit 1
      [[ "$dir" -ef / ]] && break
      dir=${dir%/*}
      dir=${dir:-/}
    done
  ) &&
  backup=$(mktemp -d "$home/thebe-backup.XXXXXXXX") &&
  archive="$backup/core.tgz" &&
  docker compose stop -t 15 &&
  tar -czf "$archive" data .env &&
  gzip -t "$archive" &&
  tar -tzf "$archive" &&
  printf 'Archive: %s\n' "$archive"
```

Check the exit status and the listing. Store a protected copy off the host.
For a backup only, run `docker compose start`. For an upgrade, return to §7.

To restore, replace the example path with the path to a trusted archive.
Check that the listing contains only `data/` and `.env`, then run the next
block in the same shell. It moves the current files out of the checkout.
The `-k` flag prevents tar from overwriting existing files.

```bash
archive="$HOME/thebe-backup.XXXXXXXX/core.tgz"
gzip -t "$archive" && tar -tzf "$archive"
```

```bash
umask 077
home=$(cd -P -- "$HOME" && pwd -P) &&
  [[ "$home" -ef "$HOME" ]] &&
  (
    dir=$home
    while :; do
      [[ -d "$dir" && -d .. && ! "$dir" -ef .. ]] || exit 1
      [[ "$dir" -ef / ]] && break
      dir=${dir%/*}
      dir=${dir:-/}
    done
  ) &&
  gzip -t "$archive" &&
  members=$(tar -tzf "$archive") &&
  grep -Fxq 'data/' <<<"$members" &&
  grep -Fxq '.env' <<<"$members" &&
  test -d data && test -f .env &&
  docker compose stop -t 15 &&
  previous=$(mktemp -d "$home/before-restore.XXXXXXXX") &&
  printf 'Previous files: %s\n' "$previous" &&
  mv data .env "$previous/" &&
  tar -xkzf "$archive" &&
  test -d data && test -f .env
```

If a command fails, keep the service stopped and inspect `$previous`.
Verify the restored files, mount permissions and matching image before running
`docker compose up -d --no-build`. Keep the previous files until verification
succeeds.

## 9. Data-directory compatibility policy

- The supported upgrade unit is the container image plus its `/data` directory.
  Store files are JSON/JSONL written atomically.
- Reads tolerate unknown fields and skip unreadable snapshots, so a new image
  reads an older `/data` without a migration step at this stage.
- Terminal capability runs, Goals, and Workers survive recreation as
  `restored`; work that was active when the previous instance stopped is
  reported as `interrupted` and is never silently replayed.
- Check release notes for configuration changes before starting the new image.
  Keep the old image and its matching backup until verification succeeds.

## 10. Release smoke test and the release gate

`scripts/smoke.mjs` is the operator-verifiable smoke test. Default mode spawns
`dist/serve.js` on a free port with a throwaway data directory and checks
health, token auth, the Host allowlist, a settings write, graceful SIGTERM, and
that the setting survives a restart. Run the Node commands from the repository
root and the Compose command from `deploy/`.

```bash
node scripts/smoke.mjs                                    # local, spawns Core
node scripts/smoke.mjs --base-url https://… --token "$THEBE_TOKEN"   # existing deployment
node scripts/smoke.mjs --keep                             # keep the temp data dir
docker compose run --rm thebe-core node scripts/smoke.mjs # inside the image
```

The local check prints `SMOKE OK (10 checks)`. For the bundled `dist/` it verifies
the package version on initial startup and after restart. An explicit alternate
build directory or existing deployment can run a different version.

The release check also exercises local notification receivers and a
simulated Docker incident with device approval and a recovery check.

```bash
bash scripts/check-release.sh     # typecheck, lint, Core and Web build, tests, smoke
```

Fetch all tags and run `node scripts/check-release-version.mjs` before
preparing a release. Core advances one patch from the latest stable tag.
The package, lockfile and Release Please manifest must agree. A result of
`prepared=true` means the current checkout contains the next patch.

The Release Please workflow runs this check on the default branch. If the
patch is prepared, the workflow skips proposing another release until the
corresponding stable tag exists. Release Please can still publish a merged
release PR marked `autorelease: pending`. When preparing the version by hand,
follow the manual release process. Editing the manifest alone creates no tag.

Run the image publishing workflow manually on a version tag from `main`.
It does not rerun the local release check.

### Live check for setup guidance

Use a fresh session with a real model. Check one unconnected service and one
working integration on the target host. Ask for read-only status, then inspect
the calls in that session. A missing connection should lead to one relevant
question and a complete `thebe:suggest` block. Continue with the installation
guide and stop before making changes. Check that the response honors confirmed
details, requests no credentials and does not claim success. A connected
service should return its actual data, including an empty result, without
prompting for installation. Compare the result with the service directly.
Check that a standalone CLI lookup finishes without waiting for a paired App.
Only the HTTP server delivers paired App requests. Pi's native tools work
independently of that transport.

### Local AstrLink Guard

On a Linux Docker host, run `bash scripts/astrlink/build.sh /absolute/new-directory`
from the repository root. The script builds [Magpie's MIT-licensed Guard package](https://github.com/yetone/magpie/tree/c5d18c5fb4f808b0504abdbfb57c1d018c2d386d/internal/pii/guard)
with a small stdin adapter, downloads [AstrLink Guard v0.1.3](https://huggingface.co/QuantumNous/astrlink-guard/tree/7216b6a3b897ef903d4b1ba367ae6fb95b0fa5e4/int8)
(Apache-2.0), checks all three model files and retains both licenses. The
build needs Git, Docker, curl and sha256sum. The running filter needs no port
or network service. Keep the directory under administrator control.

Merge these settings into the Core service and recreate the container.

```yaml
services:
  thebe-core:
    environment:
      THEBE_ASTRLINK_DIR: /opt/astrlink
      THEBE_ASTRLINK_THRESHOLD: "0.8"
    volumes:
      - /absolute/new-directory:/opt/astrlink:ro
```

Leave the directory unset for rules alone. An enabled filter runs once per
batch of new text. The session caches only hashes of clean strings. The
threshold accepts 0.5 through 1. Public URL labels are skipped to preserve
documentation links. Masking can affect addresses and identifiers in chat,
so configure services privately and address them by name.

### Live check for model privacy

In an isolated CLI session on a configured host, use the host's own private
IPv4 address to identify a real read-only task. At the outbound client, block
the request if its model messages contain the literal address. Record only
whether the address was absent and the placeholder present. Check the next
model request after the tool returns, then verify the result against the
service. Never use a credential as test input or log request bodies.

## 11. Troubleshooting

| Symptom                                                  | Cause                                                                     | Fix                                                                                                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `401` on a protected route                               | Missing or invalid credentials                                            | Check the active token or sign in again if the Web session expired.                                                                            |
| `403` with `token_scope` on a route other than `/mcp`    | The token was made with `--scope`, which limits it to `/mcp`              | Use a token made without `--scope` for `/v1`; keep scoped tokens for agents on `/mcp`                                                          |
| `403` on writes, reads fine                              | `Host` header not in the allowlist and not a local/private name           | Add the untrusted API host name to `THEBE_ALLOWED_HOSTS` and restart. Loopback, private IPs, `.local`, and `.ts.net` are trusted automatically |
| Client needs the token                                   | First start generated one                                                 | Read it from the startup logs (`THEBE_TOKEN ...`) or `deploy/data/config/token`                                                                |
| `docker build` fails with `--mount requires BuildKit`    | Legacy (pre-BuildKit) builder                                             | Use Docker 23+/Compose v2, or `DOCKER_BUILDKIT=1 docker build`                                                                                 |
| `Could not find @earendil-works/pi-ai dist`              | Pruned install lost the nested copy                                       | Reinstall with `npm ci --omit=dev`                                                                                                             |
| Agent cannot write files                                 | Host permissions block the mapped container user                          | Check the NAS user mapping and ACLs for both mounts (§1.2).                                                                                    |
| OAuth startup says no pre-registered client              | Issuer is set without clients and DCR is off                              | Create `$THEBE_CONFIG_DIR/oauth-clients.json`, set `THEBE_OAUTH_CLIENTS`, or deliberately enable DCR                                           |
| OAuth rejects the issuer or redirect URI                 | Public URLs need HTTPS, the issuer needs no path, redirects match exactly | Use the connector's exact callback and a stable HTTPS origin; HTTP is accepted only on loopback                                                |
| Connector shows the authorization page but no code works | Pairing codes are one-time and expire                                     | Issue a new code from the main listener and enter it before `expiresAt`                                                                        |
