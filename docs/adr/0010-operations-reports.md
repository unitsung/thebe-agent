# Build daily and weekly reports from retained operations evidence

Accepted 2026-12-30.

## Decision

Read the existing audit log and retained rotations on demand. Stream the
files once and deduplicate entries by audit ID. Keep only aggregate
counts and the IDs needed during the scan. No model call or second copy of the raw audit is required.

A day starts at midnight UTC. Weeks start Monday. Return seven consecutive
periods ending with the selected period. While it is in progress, compare
only the elapsed interval with the same part of the prior period. The
trend still includes the entire prior period. Bucket ends are exclusive.

Count each inspection, resource observation and anomaly each time it
appears. A partial or unavailable check never counts as a pass. Count
container start and restart attempts by the provider result. A successful
write alone cannot establish recovery. Count explicit Activity denials
separately.

## Optional subscriptions

Each enabled notification target can subscribe to daily reports, weekly
reports or both. The default is off. Send the previous completed day at
00:00 UTC and the previous completed week on Mondays at 00:00 UTC. On
restart or return from maintenance, consider the latest completed period
only if the settings predate the boundary. Suppress empty or disabled
audit sources. Changes to notification settings defer catch-up until the
next boundary.

Use normal-priority completion notices. The report is already a summary,
so skip digest aggregation. Respect quiet hours, rate limits, channel
identity and unsubscribe before delivery. Stable IDs deduplicate reports
within the outbox retention window. An acceptance test using a local
receiver verifies one message per subscribed period across a restart.

## Limits and acceptance

Report disabled logging, an empty history, skipped records and the oldest
retained timestamp. Rotation and gaps can lower totals. A zero count
describes available evidence only. The downloadable JSON contains no
identities, credentials, raw errors, resource IDs or request bodies.

[HTTP coverage](../../tests/delivery/http/routes/operations/reports.test.ts)
exercises rotation, duplicate entries, incomplete current periods, malformed
data, period boundaries and range validation. In **Schedules → Operations
reports**, switch between daily and weekly views, navigate periods and
compare the downloaded totals with the displayed trend.
