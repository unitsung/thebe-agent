# Diagnose an inspection incident once and verify recovery on its Ticket

Accepted 2026-12-30.

## Decision

The inspection already has a sorted list of abnormal containers. When a
new incident starts, use the existing read-only diagnosis preview for up
to three unhealthy or non-running containers. Skip the host inventory
and limit the combined wait to three seconds. A timeout stops further
reads. An in-flight provider request may finish later. The alert and Ticket
can proceed without a diagnosis.

Store only the resource fingerprint, diagnosis code and restart suggestion
in the opening Ticket input. Keep raw container identifiers out of the
schedule file. Repeated failures reuse the same Ticket across restarts.
Keep the first finding separate even when its preview times out. A later
finding cannot silently become the restart target. For disk space and
downloads, use the first finding directly without reading the host again.
Only a separate operator request can start the approval flow described
in [ADR 0008](0008-inspection-restart-approval.md).

## Recovery

Derive history from the schedule binding and Ticket inputs. A recovery
must follow the opening input on the same Ticket, reference that trigger
and report a complete pass with zero anomalies. Mark an older incident
without this evidence as unverified. A successful action alone leaves the
incident active. Running the same inspection again checks recovery without
closing the Ticket or introducing another incident store.

## Acceptance

After `npm run build`, run `node scripts/smoke-inspection-incidents.mjs`.
The script starts Core with a local Docker fixture, checks the redacted
opening evidence, restarts Core, and submits the same simulated approval
twice. Expect one restart and recovery on the original Ticket only after
the inspection passes. The recipe tests cover timeout and repeat failures.
