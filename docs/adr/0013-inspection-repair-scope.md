# Bind each repair to its inspection ticket and resource

Accepted 2026-12-30. Extends [ADR 0007](0007-inspection-incident-evidence.md)
and [ADR 0008](0008-inspection-restart-approval.md).

## Diagnose together, approve separately

Group repeated memory, storage, exit or probe findings across distinct
resource fingerprints from the same opening inspection. For a disk error
or stalled or failed download, look for the nearest schedule-originated
low-space incident within 15 minutes either way. This timing is a clue.
Verify the shared volume or dependency before acting. The hypothesis
changes neither recommendations nor permissions.

Allow one decision per opening fingerprint and ticket. Without a fingerprint,
only the primary diagnosis qualifies. A request for a start requires the
original exited diagnosis and a currently exited container. Revalidate the
same instance, resource, diagnosis, capability and active ticket before
execution. Generic diagnoses cannot replace an inspection approval, and
activity rotation preserves decisions until the inspection closes.
A delayed approval referring to a withdrawn record must fail.

## Interruptions and recovery

Before a provider write, atomically persist a provisional receipt with
`outcomeUncertain`. A persisted store is necessary for crash recovery.
If that write fails, skip the provider call. A process restart before
finalization leaves the outcome unknown. Retrying the same request returns
the marker. Check actual state before deciding on any further action.
This design assumes one Core writer for a store. It cannot prove that a
remote provider completed an interrupted request.

After a successful write, persist the final receipt and run the same inspection
once. The incident remains active when another resource is unhealthy or the
inspection cannot verify recovery. Manual recheck remains available.
A replay does not run another inspection.

## Acceptance

[Action service tests](../../tests/agent/capabilities/action/service.test.ts)
reopen the store while the provider is suspended and exercise persistence
failure. [Recipe tests](../../tests/app/recipes.test.ts) cover two independent
repairs, cross-target rejection, ordinary diagnoses, withdrawal and more
than 50 activities after a denial. [History tests](../../tests/delivery/http/routes/work/inspection-incidents.test.ts)
check the correlation window.
