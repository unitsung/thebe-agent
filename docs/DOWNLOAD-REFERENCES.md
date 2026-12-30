# Verify conversation download controls

Run this check on Linux with Node.js, the repository dependencies,
`ip`, `unshare`, and qBittorrent 5.x. The kernel must allow unprivileged
user and network namespaces. The script starts a temporary qBittorrent
profile in a network namespace with only loopback enabled. It passes
`--confirm-legal-notice` to that process.

From the repository root, run the following command.

```sh
sh scripts/smoke-download-references.sh
```

If `qbittorrent-nox` is outside your search path, set
`THEBE_TEST_QBITTORRENT_NOX` to the executable's path.

The test starts two synthetic magnets with the same name. Both identifiers
appear in the name, category, and save path. The fixture controls one task
independently to reproduce a state change during approval. The test counts
the Agent's requests separately. It checks the following results.

- Each page yields a distinct reference. Neither torrent identifier appears
  in the selected task prompt, model results, events, history, approval, or receipt.
- A different session, a changed connection revision, or five minutes on the
  test clock invalidates the reference. Refresh with `download_list`.
  A stopped service returns `download_unavailable` for a fresh reference.
- Pending, denied, and stale approvals send zero control requests.
  The approved pause sends one request for the chosen task.
  Repeating that request returns the same receipt.

qBittorrent can return the previous phase immediately after accepting a pause.
An `unverified` receipt records that first observation. Check `download_status`
again before considering another action. The test polls the engine until the
selected task is paused.

Run the following tests for provider errors, disappearance and re-addition,
and paths that look identical after redaction.

```sh
node_modules/.bin/vitest run tests/agent/capabilities/pipeline/download-control.test.ts tests/app/services/download-control.test.ts
```

Core retires existing references after a targeted read confirms the task is
gone or detects a changed addition time. An engine that reuses the same ID
and addition time between reads can make a replacement indistinguishable.
The direct `/v1/downloads` API continues to use native IDs.
