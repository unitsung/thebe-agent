# Sandbox status

Thebe uses Pi. On macOS and Linux hosts, the OS sandbox wraps shell commands
with Seatbelt or bubblewrap. A release container relies on its container
boundary and does not start a second sandbox.

## Implemented

- Pi host writes are limited to the workspace and temporary directory. Reads
  are open except `~/.ssh`, `~/.aws`, `~/.gnupg`, and `~/.thebe`.
- Pi host network access starts closed. An unmatched host asks through the
  active Session, remembered allows and denies persist, and overlapping
  sandboxed commands cannot be attributed to one Session so the host is denied.
- Missing Pi dependencies and failed setup refuse the command. The wrapper has
  no unconfined fallback.
- The release container uses a read-only root filesystem, drops all Linux
  capabilities, enables `no-new-privileges`, and mounts `/tmp` as tmpfs.
- `GET /v1/system/isolation`, `thebe doctor`, and startup warnings expose the
  effective mode.

## Open gaps

- **Container egress.** The default container has no outbound filter.
  See [network checks](CONTAINER-EGRESS.md) for home and managed setups.
- **Read scope.** The Pi sandbox deliberately allows broad host reads outside
  the denied credential directories. A runtime process in the release container
  can also see the writable `/data` mount. Workspace confinement governs Core
  file tools and sandbox writes; it is not a read-only view of every mounted
  path.
- **Windows.** The upstream sandbox has an alpha Windows backend. Thebe does not
  currently claim a verified Windows host posture.

## Operator checks

```bash
thebe doctor
curl -s -H "X-Thebe-Token: $THEBE_TOKEN" \
  http://127.0.0.1:8787/v1/system/isolation
```

The report includes `runtimeId`, `inContainer`, `sandbox.mode` (`off` or `os`)
and known relaxed boundaries. `sandbox.verified` reports whether OS dependencies
were checked. It does not verify container mounts or egress. The Web system settings
show which protection layer applies and whether commands are blocked. Session
approval modes cannot switch the command guard or OS sandbox off.
