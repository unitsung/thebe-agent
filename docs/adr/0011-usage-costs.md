# Estimate model spend and alert on a monthly budget

Accepted 2026-12-30.

## Decision

Use the existing UTC usage ledger for chat and background work. Store USD
estimates alongside token counts. Core has no provider invoice feed. Pi
reports usage for assistant responses, tools, standalone calls, compaction
and branch summaries. Start each prompt at the current transcript position
and exclude any inherited history. Group new entries by provider and model.
Count a run once per model and keep unattributed usage under `unknown`.
For runtimes with aggregate counters only, use positive counter deltas.

Use the runtime's positive cost for each entry. If missing or
zero, apply the exact provider and model's configured prices per million
uncached input, output, cache read and cache write tokens. Explicit zero
prices represent free tokens. Price changes apply to subsequent runs.

When neither source is available, keep the token count and mark the run
unpriced. The report exposes `unpricedRuns` and `fallbackRuns`, omitting
zero counters. Historical rows retain their recorded cost but count as
unverified because the old format did not record pricing coverage. Show
partial estimates and distinguish unknown prices from known zero charges.

## Attribution

Record daily session, task, expert and rule totals in the same transaction
as each newly metered batch. Derive attribution from the Thebe session,
the worker's parent and profile, and the Ticket linked to the Goal. Use
the worker run when no Ticket is available. Charge a rule only when the
Ticket's mandate identifies one matched rule. An evaluation's own cost
cannot be assigned to a rule before the outcome is known.

Store dimension-specific digests of attribution IDs. Render fixed aliases
for the main session and built-in experts. Other IDs remain pseudonymous,
so repeated labels can be correlated across days. A digest of a predictable
name can still be guessed. Keep these reports private. Never copy task
descriptions, prompts, titles or rule text into the ledger.

Retain up to 1,024 distinct labels per dimension per UTC day, pruning
days outside the 365-day window on subsequent writes. Show the 50 largest
recorded groups in each dimension, ordered by cost then tokens. Subtract
their totals from the same snapshot of the ledger to include legacy rows,
overflow and uncertain attribution in the remainder. A dimension accounts
for the full ledger independently of the others. No backfill is attempted.

## Budget and delivery

The monthly USD budget starts disabled and defaults to an 80% warning.
Choose a warning from 1 to 99 percent. An empty monthly budget in Lite
Admin disables alerts. The window always starts at midnight UTC on the
first day of the month, independent of the selected report period. The
daily autonomous token limit continues to control background work.
Monthly spend alerts never pause work.

Persist prices, coverage, budget settings and the highest alert level per
month in side tables in `usage/tokens.sqlite`. Existing processes can keep
using the original usage table. Serialize writes in SQLite. Commit each
run with its coverage and any new alert level before dispatching to the
existing budget notification and push channels. A jump across both levels
issues a single budget-reached notice. Restarts and settings changes do
not rearm an issued level in the same month. Reads never issue notices.
Changing a budget updates visible status immediately. The next metered
run evaluates delivery.

Save the pending handoff in the same transaction as the alert level.
After one minute another process can claim an interrupted handoff. Core
checks pending rows on startup and after maintenance. Recheck the month,
budget and alert level before retrying. A higher level supersedes a pending
warning. Disabling the budget cancels pending handoffs. A successful
handoff deletes only the current lease. Retries use a stable notice ID.
Provider delivery remains best effort. The current status remains visible
in Thebe Web and the terminal's `/usage`.

## Verification

The usage route tests exercise configurable rates, no retroactive repricing,
automatic notification delivery across app instances, month rollover,
free and unknown rates, and validation. Ledger tests cover mixed writers,
provider isolation, fractional amounts and failed delivery. The web tests
cover presentation and malformed reports.

Thebe Web compares tokens, runs and estimated cost with the preceding
equal UTC period and groups totals by provider and model. The API returns
a comparison only when both periods fit the 365-day retention window.
The current day may be incomplete. Missing days contain zero recorded
usage. Write the digest of each session and entry ID in the transaction
that records its cost. Repeating a batch after a restart skips entries
already recorded. Keep transcripts and raw identifiers out of the ledger.
