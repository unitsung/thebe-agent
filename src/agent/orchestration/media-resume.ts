import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeFileAtomicSync } from "../../atomic-write.ts";
import { hashParameters } from "../security/audit-log.ts";

import {
  request,
  entry,
  entries,
  service,
  type MediaResume,
  type MediaEntry,
} from "./media-resume-contract.ts";
const week = 7 * 24 * 3600 * 1000;

export function mediaResume(
  dir: string | undefined,
  owner: unknown,
  connection: (service: string) => unknown,
  now: () => number = Date.now
) {
  const folder = dir && join(dir, "media-resume");
  const file = folder && join(folder, hashParameters(owner) + ".json");
  let memory: z.infer<typeof entries> = [];
  function load() {
    let rows = memory;
    if (file) {
      try {
        rows = entries.parse(JSON.parse(readFileSync(file, "utf8")));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw e;
      }
    }
    const time = now();
    return rows.filter((r) => r.at <= time && time - r.at < week);
  }
  const scope = (name: string) => hashParameters(connection(name));
  function persist(rows: MediaEntry[]) {
    entries.parse(rows);
    if (file && folder) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileAtomicSync(file, JSON.stringify(rows), { mode: 0o600 });
    } else memory = rows;
  }
  const journal: MediaResume = {
    find(provider?: string) {
      try {
        const row = load().find(
          (r) => !provider || service(r.request) === provider
        );
        if (!row) return { status: "no_checkpoint" } as const;
        const name = service(row.request);
        if (row.scope !== scope(name))
          return { status: "configuration_changed" } as const;
        return { status: "ready", name, ...row } as const;
      } catch {
        return { status: "checkpoint_unavailable" } as const;
      }
    },
    save(input: unknown, identity?: string, recovery = "pending") {
      const parsed = request.safeParse(input);
      if (!parsed.success) return false;
      const name = service(parsed.data);
      try {
        const row = entry.parse({
          request: parsed.data,
          at: now(),
          scope: scope(name),
          identity,
          recovery,
        });
        const rows = [
          row,
          ...load().filter(
            (r) =>
              service(r.request) !== name ||
              (r.recovery === "pending" &&
                hashParameters(r.request) !== hashParameters(row.request))
          ),
        ];
        persist(rows);
        return true;
      } catch {
        return false;
      }
    },
  };
  return {
    ...journal,
    pending() {
      return load().filter(
        (r) =>
          r.recovery !== "checked" &&
          r.recovery !== "review" &&
          scope(service(r.request)) === r.scope
      );
    },
    finish(
      original: MediaEntry,
      recovery: NonNullable<MediaEntry["recovery"]>
    ) {
      const rows = load();
      const row = rows.find(
        (r) => hashParameters(r) === hashParameters(original)
      );
      if (!row || scope(service(row.request)) !== row.scope) return;
      row.recovery = recovery;
      row.checkedAt = now();
      persist(rows);
      return row;
    },
  };
}
export type MediaJournal = ReturnType<typeof mediaResume>;
