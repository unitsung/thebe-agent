import { randomUUID } from "node:crypto";
import type { ContainerSummary } from "../capabilities/containers.ts";
import type { DownloadItem, FileEntry } from "../capabilities/pipeline.ts";
import { evidenceText, inspectionCoverage, type Inspection } from "./page.ts";
import { redactStructured } from "../security/redaction.ts";
import { httpError } from "../types.ts";
import { downloadDisplayName } from "../pipeline/download-references.ts";
import type { NormalizedEvent } from "../runtime/interface.ts";

const PAGE_SIZE = 10;
const MAX_ROWS = 500;
const MAX_SNAPSHOTS = 64;
const TTL = 5 * 60_000;

export const listingColumns = {
  container_list: ["name", "image", "state", "status"],
  download_list: [
    "name",
    "state",
    "progress",
    "sizeBytes",
    "downloadSpeedBytes",
    "etaSeconds",
  ],
  files_list: ["name", "isDirectory", "sizeBytes", "modifiedAt"],
} as const;

type Source =
  | { toolName: "container_list"; inspection: Inspection<ContainerSummary> }
  | { toolName: "download_list"; inspection: Inspection<DownloadItem> }
  | {
      toolName: "files_list";
      inspection: Inspection<FileEntry>;
      total: number;
    };
type Row = Record<string, string | number | boolean>;
type Snapshot = {
  sessionId: string;
  toolCallId: string;
  snapshotId: string;
  toolName: keyof typeof listingColumns;
  expiresAt: number;
  total: number;
  rows: Row[];
  unreachable?: string[];
  coverage: ReturnType<typeof inspectionCoverage>;
};

function project({ toolName, inspection }: Source): Row[] {
  return inspection.rows.slice(0, MAX_ROWS).map((item) => {
    const row: Row = {};
    for (const key of listingColumns[toolName]) {
      const value: unknown = Object.hasOwn(item, key)
        ? Reflect.get(item, key)
        : undefined;
      if (typeof value === "string") row[key] = evidenceText(value);
      if (
        typeof value === "boolean" ||
        (typeof value === "number" &&
          Number.isFinite(value) &&
          Math.abs(value) <= Number.MAX_SAFE_INTEGER)
      )
        row[key] = value;
    }
    if (toolName === "download_list" && "engine" in item)
      row.name = evidenceText(downloadDisplayName(item));
    return redactStructured(row) as Row;
  });
}

function page(snapshot: Snapshot, offset: number) {
  const { rows, ...metadata } = snapshot;
  const nextOffset = offset + PAGE_SIZE;
  return {
    type: "listing" as const,
    ...metadata,
    offset,
    ...(nextOffset < rows.length ? { nextOffset } : {}),
    rows: rows.slice(offset, nextOffset),
  };
}

export type ListingPage = ReturnType<typeof page>;
export type ListingRef = Pick<
  Snapshot,
  "sessionId" | "toolCallId" | "toolName" | "snapshotId" | "expiresAt"
>;
export type PublishListing = (source: Source) => void;
export type ListingPublisher = (
  toolCallId: string
) => PublishListing | undefined;

export function listingCoverage(source: Source, hasMore: boolean) {
  const coverage = inspectionCoverage(source.inspection, hasMore);
  if (
    (source.toolName === "files_list" &&
      source.total > source.inspection.checked) ||
    source.inspection.rows.length > MAX_ROWS
  ) {
    coverage.flags = coverage.flags.filter((flag) => flag !== "checked_empty");
    if (!coverage.flags.includes("window_limited"))
      coverage.flags.push("window_limited");
  }
  return coverage;
}

/** Only a compatible foreground prompt can publish. No rows enter the event log or a tool result. */
export function createListingCards(now: () => Date) {
  const active = new Map<string, { snapshot: Snapshot; toolName: string }[]>();
  const snapshots = new Map<string, Snapshot>();
  function publisher(sessionId: string, parentTool?: string): ListingPublisher {
    return (toolCallId) => {
      const turn = active.get(sessionId);
      if (!turn) return;
      return (source) => {
        if (active.get(sessionId) !== turn) return;
        const total =
          source.toolName === "files_list"
            ? source.total
            : source.inspection.rows.length;
        const unreachable = source.inspection.unreachable
          ?.slice(0, 10)
          .map(evidenceText);
        const snapshotId = randomUUID();
        const issued = now().getTime();
        if (turn.length >= MAX_SNAPSHOTS) turn.shift();
        turn.push({
          toolName: parentTool ?? source.toolName,
          snapshot: {
            sessionId,
            toolCallId,
            snapshotId,
            toolName: source.toolName,
            expiresAt: issued + TTL,
            total,
            rows: project(source),
            ...(unreachable?.length ? { unreachable } : {}),
            coverage: listingCoverage(
              source,
              source.inspection.rows.length > PAGE_SIZE
            ),
          },
        });
      };
    };
  }
  return {
    publisher,
    begin(sessionId: string) {
      active.set(sessionId, []);
    },
    complete(
      sessionId: string,
      event: Extract<NormalizedEvent, { type: "tool_end" }>
    ) {
      const turn = active.get(sessionId);
      if (!turn?.length) return;
      let call = event.toolCallId;
      if (!turn.some((item) => item.snapshot.toolCallId === call)) {
        // DSH may omit callId on tools/call. Only correlate an unambiguous bridge request.
        const matches = turn.filter(
          (item) =>
            item.snapshot.toolCallId.startsWith("session-tool-") &&
            event.toolName.endsWith(item.toolName)
        );
        if (new Set(matches.map((item) => item.snapshot.toolCallId)).size !== 1)
          return;
        call = matches[0]!.snapshot.toolCallId;
      }
      for (const item of turn.slice()) {
        const { snapshot } = item;
        if (snapshot.toolCallId !== call) continue;
        turn.splice(turn.indexOf(item), 1);
        if (
          event.isError ||
          evidenceText(event.toolCallId) !== event.toolCallId
        )
          continue;
        snapshot.toolCallId = event.toolCallId;
        if (snapshots.size >= MAX_SNAPSHOTS)
          snapshots.delete(snapshots.keys().next().value!);
        snapshots.set(snapshot.snapshotId, snapshot);
      }
    },
    end(sessionId: string) {
      active.delete(sessionId);
    },
    clear(sessionId: string) {
      for (const [id, entry] of snapshots)
        if (entry.sessionId === sessionId) snapshots.delete(id);
    },
    refs(sessionId: string, toolCallId: string): ListingRef[] {
      const refs = [];
      for (const entry of snapshots.values()) {
        if (entry.sessionId !== sessionId || entry.toolCallId !== toolCallId)
          continue;
        const { snapshotId, toolName, expiresAt } = entry;
        refs.push({ sessionId, toolCallId, snapshotId, toolName, expiresAt });
      }
      return refs;
    },
    read(sessionId: string, snapshotId: string, offset = 0) {
      const entry = snapshots.get(snapshotId);
      if (!entry || entry.sessionId !== sessionId)
        throw httpError(404, "No such listing", "listing_not_found");
      if (entry.expiresAt <= now().getTime()) {
        entry.rows = [];
        throw httpError(410, "Listing expired", "listing_expired");
      }
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > entry.rows.length
      )
        throw httpError(400, "Invalid listing offset", "invalid_offset");
      return page(entry, offset);
    },
  };
}
