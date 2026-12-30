# Request device approval from a current inspection incident

Accepted 2026-12-30.

## Decision

An operator can request a restart from an active incident in Lite Admin.
The request identifies the schedule and Ticket. Core derives the container
from the opening diagnosis and a fresh inventory of the bound instance.
The caller cannot supply a raw container ID or grant approval. For per-resource
requests and starting exited containers see [ADR 0013](0013-inspection-repair-scope.md).

Serialize the request with schedule changes. Check the binding, the
original resource fingerprint and the current diagnosis. A new finding
of memory or disk exhaustion rules out a restart. Give the inventory
and diagnosis together five seconds. If the provider is unavailable,
leave the Ticket in place and let the operator retry.

## Approval and recovery

Reuse the Activity record and its existing device notification. Link the
record to the inspection Ticket and retain the link on the action receipt.
Repeated requests return the retained approval or receipt. A pending
request for the same container from another workflow stays in place.

Before executing an approved request, revalidate the incident and current
container. Use the inspection diagnosis run ID to deduplicate retries even
if clients supplied different keys. Denials remain visible as rejected
receipts. Retiring an incident withdraws its pending request.

The action result and the next inspection answer different questions.
Show both. A successful restart alone cannot mark a Ticket recovered.
Run `node scripts/smoke-inspection-incidents.mjs` after building Core to
exercise duplicate requests, a Core restart, duplicate approval and
recovery on a local Docker fixture.
