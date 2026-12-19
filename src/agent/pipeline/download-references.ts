import { randomBytes } from "node:crypto";
import {
  DOWNLOAD_ENGINES,
  type DownloadConnection,
  type DownloadEngine,
  type DownloadItem,
  type DownloadProvider,
} from "../capabilities/pipeline.ts";

const LIFETIME_MS = 5 * 60_000;
const MAX_REFERENCES = 10_000;

export type DownloadTarget = Pick<
  DownloadConnection,
  "instanceId" | "connectionRevision"
> & {
  engine: DownloadEngine;
  nativeId: string;
  errorCode?: string;
};

type ScopedDownloadRef = DownloadConnection & {
  ref: string;
  sessionId: string;
  engine: DownloadEngine;
  nativeId: string;
  expiresAt: number;
};

export class DownloadReferenceError extends Error {
  constructor(
    readonly code:
      | "download_ref_invalid"
      | "download_unavailable" = "download_ref_invalid"
  ) {
    super(
      code === "download_unavailable"
        ? "The downloader did not answer. Check its connection and retry the read."
        : "This download reference is unavailable. Refresh with download_list."
    );
  }
}

function matches(
  expected: DownloadConnection,
  current: DownloadConnection | undefined
) {
  return (
    current?.instanceId === expected.instanceId &&
    current.connectionRevision === expected.connectionRevision
  );
}

export function downloadDisplayName(
  item: Pick<DownloadItem, "id" | "engine" | "name">
) {
  return item.engine === "aria2" &&
    item.name.toLowerCase() === item.id.toLowerCase()
    ? ""
    : item.name;
}

export function modelItem(
  { id, hash: _hash, ...item }: DownloadItem,
  ref: string
) {
  // Engines can repeat the native id in filenames or errors, or use it as the name.
  const nativeId = /^[0-9a-f]{16,64}$/i.test(id) ? new RegExp(id, "gi") : id;
  return {
    ...item,
    // aria2 falls back to the GID before a filename exists. A rotating ref is not a filename.
    name: downloadDisplayName({ ...item, id }).replaceAll(nativeId, ref),
    message: item.message?.replaceAll(nativeId, ref),
    category: item.category?.replaceAll(nativeId, ref),
    savePath: item.savePath?.replaceAll(nativeId, ref),
    contentPath: item.contentPath?.replaceAll(nativeId, ref),
    ref,
  };
}

/** Shared by this Agent's session handles, including a resumed conversation. */
export function createDownloadReferences(
  provider: DownloadProvider,
  now: () => Date
) {
  const entries = new Map<string, ScopedDownloadRef>();

  function connection(engine: DownloadEngine): DownloadConnection | undefined {
    // Injected providers without a settings store live only as long as this registry.
    if (!provider.connection)
      return { instanceId: engine, connectionRevision: "local" };
    try {
      return provider.connection(engine);
    } catch {
      return undefined;
    }
  }

  return (sessionId: string) => {
    function issue(item: DownloadItem, binding = connection(item.engine)) {
      if (!binding || !item.id || item.hash !== item.id)
        throw new DownloadReferenceError();
      const issuedAt = now().getTime();
      for (const [key, entry] of entries) {
        if (entry.expiresAt > issuedAt && entries.size < MAX_REFERENCES) break;
        entries.delete(key);
      }
      const ref = `dl_${randomBytes(16).toString("hex")}`;
      entries.set(ref, {
        ...binding,
        ref,
        sessionId,
        engine: item.engine,
        nativeId: item.id,
        expiresAt: issuedAt + LIFETIME_MS,
      });
      return modelItem(item, ref);
    }

    function startList(engine?: string) {
      const sources = engine ? [engine] : provider.service.split("+");
      const bindings = new Map<DownloadEngine, DownloadConnection>();
      for (const name of DOWNLOAD_ENGINES) {
        if ((engine || provider.connection) && !sources.includes(name))
          continue;
        const binding = connection(name);
        if (!binding) throw new DownloadReferenceError();
        bindings.set(name, binding);
      }
      if (!bindings.size) throw new DownloadReferenceError();
      const refs: string[] = [];
      const issuePage = (items: DownloadItem[]) => {
        for (const [name, binding] of bindings) {
          if (!matches(binding, connection(name)))
            throw new DownloadReferenceError();
        }
        return items.map((item) => {
          const binding = bindings.get(item.engine);
          if (!binding) throw new DownloadReferenceError();
          const model = issue(item, binding);
          refs.push(model.ref);
          return model;
        });
      };
      return {
        issue: issuePage,
        bindings: [...bindings].map(
          ([name, { instanceId, connectionRevision, capabilities }]) => [
            name,
            instanceId,
            connectionRevision,
            capabilities,
          ]
        ),
        valid() {
          const time = now().getTime();
          return refs.every((ref) => (entries.get(ref)?.expiresAt ?? 0) > time);
        },
      };
    }

    function resolve(ref: unknown) {
      if (typeof ref !== "string") return undefined;
      const target = entries.get(ref);
      if (!target || target.sessionId !== sessionId) return undefined;
      const current = connection(target.engine);
      if (target.expiresAt <= now().getTime() || !matches(target, current)) {
        entries.delete(ref);
        return undefined;
      }
      return { ...target, capabilities: current?.capabilities };
    }

    async function status(ref: unknown) {
      const target = resolve(ref);
      if (!target) throw new DownloadReferenceError();
      let item: DownloadItem | undefined;
      try {
        item = await provider.get(target.nativeId);
      } catch {
        throw new DownloadReferenceError("download_unavailable");
      }
      if (!resolve(ref)) throw new DownloadReferenceError();
      if (item === undefined) return undefined;
      if (
        item.engine !== target.engine ||
        item.id !== target.nativeId ||
        item.hash !== target.nativeId
      )
        throw new DownloadReferenceError();
      return modelItem(item, target.ref);
    }

    async function selected(target: DownloadTarget) {
      const current = provider.connection && connection(target.engine);
      if (
        !current ||
        !matches(target, current) ||
        !current.capabilities?.includes("download_status")
      )
        throw new DownloadReferenceError();
      const nativeId = target.nativeId.toLowerCase();
      const item = await provider.get(nativeId);
      const latest = connection(target.engine);
      if (
        !item ||
        item.engine !== target.engine ||
        item.id !== nativeId ||
        item.hash !== nativeId ||
        !matches(target, latest) ||
        !latest?.capabilities?.includes("download_status")
      )
        throw new DownloadReferenceError();
      return issue(item, latest);
    }

    return { issue, resolve, status, startList, selected };
  };
}

export type SessionDownloadReferences = ReturnType<
  ReturnType<typeof createDownloadReferences>
>;
