# Record channel test delivery and link opens independently

Accepted 2026-12-30. Extends [ADR 0006](0006-channel-test-receipts.md).

## Decision

In Lite Admin, select **Notifications → Track the next test** before
sending one test. Tracking resets after that send. It shares the admin
origin with the recipient, so use a trusted destination and check that
the recipient can reach this address. A loopback address works only on
the same host. Split Web and API origins cannot use this option.

An authenticated client can also send `POST /v1/notifications/test` with
`{"targetId":"ops","trackReceipt":true}` and an `Origin` header matching
the Core host and port. Use HTTPS or HTTP on loopback. Without the opt-in,
the existing test message and manual confirmation workflow stay unchanged.

Core generates a random 256-bit proof for the test. Only the recipient
gets the link, with the proof in the URL fragment. Core retains a digest
alongside the existing destination binding. Accepted and uncertain sends
allow reports for 15 minutes. A failed send, expired link, missing record
or changed destination cannot receive a report. Repeated reports of each
kind return the original time while the link is valid. No report resends
the message.

## Receiver integration

Run an inbox worker on a trusted host. Give only that worker a Core
credential via `THEBE_TOKEN` and configure `THEBE_CORE_URL` independently,
for example `https://core.example.test` without a trailing slash. This
credential grants administrative access. Keep it out of message payloads,
logs, command arguments and third-party services.

After the worker receives a test, pipe just its link into
`node scripts/record-notification-receipt.mjs` from a source checkout.
For ntfy, use the received message's `click` field. For SMTP, extract
the link from the decoded text body. For a webhook, acknowledge and
enqueue the received payload before processing its `deepLink` field.
The script checks the link against the configured origin and posts to
that origin with redirects disabled. It exits zero on success. It retries
HTTP 409 twice because the message can arrive before Core records the
provider response. Check the retained test before retrying a failed report.

Other authorized workers can call `POST /v1/notifications/test/receipt`
with `X-Thebe-Token` and `{"kind":"received","proof":"<64 hex digits>"}`.
The proof follows `#notification-test=` in the link. Core returns `{"at":"…"}`.
The link alone never grants API access.

## Interpreting results

The latest test, channel history and filtered export show separate times.

- `receivedAt` records the first authorized receiver report. A worker
  must be connected for automatic receipts.
- `clickedAt` records the first authenticated link open. Lite Admin clears
  the fragment from browser history and reports `kind: "clicked"` after
  sign-in. A GET preview has no effect. An authenticated automated browser
  could also open the link. This timestamp cannot establish human intent.
- `confirmedAt` records the operator's explicit confirmation after checking
  the reference. It remains available after `receiptExpiresAt` while the
  test is retained.

All three leave the provider outcome intact. Neither the proof nor its
digest appears in status, history or downloads.

## Acceptance

Run `node scripts/smoke-notification-inboxes.mjs` after building Core with
Mailpit, ntfy and OpenSSL on PATH. The local receiver reads both SMTP TLS
modes and the ntfy topic, records delivery and checks that neither a link
open nor a manual confirmation appeared automatically. The HTTP tests
cover authentication, retention, concurrent reports, restart and write
failures. In a signed-out browser, open a tracked link, check that the
fragment disappears and verify that signing in records only the link open.
