# Recheck delivery eligibility and isolate client views

Status: Accepted, 2026-12-30.

## Context

A queued approval can outlive its recipient's subscription or the approval
itself. Administrators need to explain a missed notification without seeing
device credentials. Older Lite Admin builds also need to read ordinary
schedules when Core stores both schedules and inspections.

## Decision

Keep the authoritative state in the existing activity, device and schedule
stores. At delivery time, check the current approval and device. At read
time, return the fields and record types each endpoint promises. This keeps
stale permissions out of retries and avoids teaching every client to filter
private fields or ignore unfamiliar records.

| Roadmap item                | Observable acceptance criterion                                                                                                                                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [X04](../../ROADMAP.md#x04) | After a 60-second pause, the simulated Relay accepts the pending approval once. A second drain adds no delivery. Approved and denied events each show `approval_resolved`. Expiry, revocation and unsubscribe show `notice_expired`, `device_revoked` and `device_unsubscribed` respectively. |
| [A05](../../ROADMAP.md#a05) | Filter more than 100 mixed records by device before paging. Inspect serialized history for device tokens. Check each available export separately and record absent exports as inapplicable.                                                                                                   |
| [A06](../../ROADMAP.md#a06) | Run the released Lite Admin schedule reader against development Core. Check an empty list, coexistence with an inspection, a failed inspection read and a rename. Only ordinary schedules appear in `/v1/schedules`.                                                                          |

## Consequences

History explains why delivery stopped. The approval record owns the actual
decision. A Relay acceptance does not establish device receipt. A separate
inspection query lets Lite Admin report a partial failure while keeping
ordinary schedules available. Future export formats need their own check
against the serialized output.

## Reproduce the checks

Use a checkout with the v0.1.2 release commit `fde1dd5f` available locally.
Its Lite Admin request and status modules are identical to those in v0.2.0.
The smoke test runs those two modules against a temporary Core on loopback
and restarts Core with the same data directory.

```sh
npm test -- tests/app/push/push.test.ts tests/app/push/outbox.test.ts tests/delivery/http/routes/settings/notifications.test.ts
npm run build
node scripts/smoke-legacy-schedules.mjs
```
