# Export a single device's push history from Core

Status: Accepted, 2026-12-30.

## Decision

An administrator investigating [A05](../../ROADMAP.md#a05) needs to share
retry history without sharing a device registration or the contents of an
alert. Lite Admin requests a JSON snapshot for the selected registration.
Core resolves its Relay device, reads retained history once and includes
only App push records addressed to that device.

Fetching successive pages in the browser could duplicate or miss an event
when a retry changes the sort order. The outbox already bounds retention.
A single read also gives the export and the device summary the same view of
broadcasts held during quiet hours.

## Privacy and limits

Core selects the event kind, times, delivery states and known reason codes.
It applies the same field selection to each attempt. The file omits device
and event identifiers, aliases, tokens, message content and free-form errors.
The download name is constant. Timestamps can still identify an incident.
The live history page remains the place to look up a specific event ID.

The file covers the retained window at export time. A queued broadcast can
change recipients before release. Acceptance confirms the provider response
and makes no claim about receipt on the phone.

An unassigned broadcast and a device with Relay ID `quiet` share the same
legacy target string. The quiet-hours store now records whether a skipped
notice addressed a device. A device query excludes ambiguous legacy skips.
The global history keeps them.

## Acceptance

- Select one of two devices with the same alias. Download all its retained
  records even when the history spans more than 100 entries.
- Inspect the serialized file, including nested attempts, for identifiers,
  unexpected fields, unknown reasons and records from other targets.
- Distinguish an empty history from an unavailable store or missing device.
  A failed download must leave the history visible and allow a retry.
- Open the download in both supported languages and verify the same file
  format in a desktop and a narrow mobile viewport.

Run the HTTP and quiet-hours regressions with the following command.

```sh
npm test -- tests/delivery/http/routes/system/push-history-export.test.ts tests/app/push/quiet-delivery.test.ts tests/app/push/quiet-notifier.test.ts
```

For the [Lite Admin check](../CORE-WEB-TUI.md), open the second page of
delivery history before exporting. Compare the number of items in the
download with the full retained count for the selected device.
