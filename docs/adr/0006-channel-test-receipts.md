# Keep channel test receipts separate from transport outcomes

Accepted 2026-12-30.

## Decision

The provider can accept a request without delivering it. A connection can
also fail after delivery. For A15, Core keeps the original provider status
and records a separate manual receipt timestamp. Receipt is an operator
statement. It does not prove that someone clicked a link.

Use the existing notification outbox and its retention window. Each new
test gets an event ID and shows its last eight characters in the message.
Only the test sender can create the test marker. A business event that
uses a similar ID cannot be confirmed as a test.

The outbox binds the marker to the current destination using the existing
channel identity. Changing the destination invalidates the old result for
the current target. Confirming a retained accepted or unknown test twice
returns the original timestamp. A confirmation never sends a message.

## Failure and privacy

If the provider responds but Core cannot save the record, show the delivery
outcome and the recording failure separately. An operator can start a new
test after a definite rejection. Unknown outcomes require checking the
destination first.

A queued business notification in local backoff carries a single-use retry
ID for that attempt. Persist its removal and the new due time together.
The usual queue still controls ordering and uses the original idempotency
key. A provider delay, quiet period, permanent rejection or unknown outcome
does not offer this shortcut.

Use the existing history endpoint for browsing. A separate snapshot export
applies a field allowlist to the retained channel rows on the server. As in
[ADR 0005](0005-device-history-export.md), IDs, destinations, labels, raw
errors and message content stay out of the download.

## Acceptance

Match the reference at a local receiver, confirm it, restart Core and
confirm it again. The timestamp must stay the same and the receiver must
see only one send. A rejected test, a different target, an obsolete
destination and a business event cannot acquire a receipt. Check filtered
history, the latest result per target and the downloaded JSON.
Run `node scripts/smoke-notifications.mjs` after building Core. The HTTP
tests also race two retry requests after a restart and check provider delays.
With Mailpit, ntfy and OpenSSL on the path, run
`node scripts/smoke-notification-inboxes.mjs` to check the reference in
the received email and ntfy topic before confirming.
