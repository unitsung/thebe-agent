import { registerLibrary } from "./mediary-library.mjs";
const bad = { error: "invalid_arguments" };
const sourceId = { type: "string", pattern: "^(?:prowlarr|[a-f0-9-]{36})$" };
const channels = {
  type: "array",
  items: { type: "string", pattern: "^[a-z0-9_-]{1,24}$" },
  minItems: 1,
  maxItems: 7,
  uniqueItems: true,
};

function matches(v, s) {
  if (s.enum && !s.enum.includes(v)) return false;
  if (s.type === "integer")
    return (
      Number.isSafeInteger(v) && v >= s.minimum && v <= Number.MAX_SAFE_INTEGER
    );
  if (s.type === "boolean") return typeof v === "boolean";
  if (s.type === "array")
    return (
      Array.isArray(v) &&
      v.length >= s.minItems &&
      v.length <= s.maxItems &&
      new Set(v).size === v.length &&
      v.every((x) => matches(x, s.items))
    );
  return (
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= (s.maxLength ?? 128) &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(v) &&
    (!s.pattern || new RegExp(s.pattern).test(v))
  );
}

// The Agent API does not authorize a browser session. Enable web reads only
// on an operator-selected LAN origin. Never send the management bearer here.
async function cinema(base, path, body) {
  const token = process.env.MEDIARY_WEB_GATEWAY_TOKEN;
  const r = await fetch(new URL(path, base), {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: {
      ...(token ? { authorization: "Bearer " + token } : {}),
      ...(body
        ? { "content-type": "application/json", origin: base.origin }
        : {}),
    },
    ...(body
      ? {
          method: "POST",
          body: JSON.stringify(body),
        }
      : {}),
  });
  if ([401, 403].includes(r.status))
    return { error: "cinema_login_or_permission_required" };
  if (r.status === 404) return { error: "not_found_or_disabled" };
  if (r.status === 429) return { error: "rate_limited" };
  if (r.status >= 500) throw Error("Cinema unavailable");
  const data = await r.json();
  if (!r.ok)
    return {
      error: [
        "unconfigured",
        "source_failed",
        "restricted",
        "partition_changed",
      ].includes(data?.code)
        ? data.code
        : "cinema_request_rejected",
    };
  if (!data || typeof data !== "object" || data.error)
    throw Error("Invalid response");
  return data;
}

export function mediaryOperations({
  admin,
  base,
  tool,
  string,
  positive,
  identity,
  request,
  label,
  work,
  count,
  search,
  storageId,
}) {
  const tools = [],
    handlers = new Map(),
    writes = new Set();
  const manage = admin && process.env.MEDIARY_ALLOW_MANAGE === "true";
  function add(name, description, properties, required, fn, write = false) {
    if (write && !manage) return;
    const spec = tool(name, description, properties, required);
    tools.push(spec);
    if (write) writes.add(name);
    handlers.set(name, (a) => {
      if (
        !a ||
        typeof a !== "object" ||
        Array.isArray(a) ||
        required.some((k) => !Object.hasOwn(a, k)) ||
        Object.entries(a).some(
          ([k, v]) =>
            !Object.hasOwn(properties, k) || !matches(v, properties[k])
        )
      )
        return bad;
      return fn(a);
    });
  }
  const labels = (values) => values.map(label).filter(Boolean);
  const number = (n) => (count(n) ? n : null);
  function describe(s) {
    return {
      id: label(s.id),
      revision: number(s.revision),
      kind: label(s.kind),
      name: label(s.name),
      enabled: s.enabled === true,
      channels: labels(s.capabilities.media),
      subtitles: label(s.capabilities.subtitles),
      issue: label(s.issue),
      lastProbe: label(s.lastProbe),
    };
  }
  function observation(o) {
    return o
      ? {
          status: label(o.status),
          reason: label(o.reason),
          count: number(o.count),
          matched: Array.isArray(o.matched)
            ? labels(o.matched)
            : typeof o.matched === "boolean"
              ? o.matched
              : null,
        }
      : null;
  }
  function report(d) {
    return {
      status: label(d.status),
      reason: label(d.reason),
      manifest: label(d.manifest?.status),
      media: observation(d.media),
      subtitleSearch: observation(d.subtitles?.search),
      subtitleFetch: observation(d.subtitles?.fetch),
    };
  }
  add(
    "sources",
    "List installed sources, revisions, enabled channels and subtitle support. Availability still requires verification.",
    {},
    [],
    async () => {
      const d = await request("discovery");
      if (d.error) return d;
      return {
        channels: labels(d.channels),
        sources: d.sources.map(describe),
        role: label(d.environment?.role),
      };
    }
  );
  const query = { ...identity, episode: positive, sourceId, channels };
  function scope(a) {
    const w = work(a);
    if (!w || (a.episode && !w.season)) return;
    return {
      keyword: w.query,
      channels: a.channels,
      episode: a.episode,
      ...(w.type
        ? {
            mediaContext: {
              mediaType: w.type,
              tmdbId: w.tmdbId,
              season: w.season,
            },
          }
        : {}),
    };
  }
  add(
    "verify_source",
    "Probe one installed source for media and subtitle coverage. May consume provider quota.",
    query,
    ["query", "sourceId"],
    async (a) => {
      const q = scope(a);
      if (!q) return bad;
      const d = await request("discovery", {
        operation: "verify",
        sourceId: a.sourceId,
        ...q,
      });
      return d.error ? d : report(d);
    }
  );
  add(
    "inspect_sources",
    "Narrow search by source, channels or TV episode. This cannot order a release.",
    query,
    ["query"],
    (a) => {
      if (!scope(a)) return bad;
      return search(work(a), {
        channels: a.channels,
        sourceIds: a.sourceId ? [a.sourceId] : undefined,
        episode: a.episode,
      });
    }
  );
  if (admin) {
    add(
      "settings",
      "Check drive, metadata, model and schedule readiness without returning credentials.",
      {},
      [],
      async () => {
        const d = await request("config");
        if (d.error) return d;
        return {
          storages: d.storages
            .filter((s) => !storageId || storageId === s.id)
            .map((s) => label(s.brand)),
          modelConfigured: !!d.llm?.modelId,
          tmdbConfigured: !!d.tmdbApiKey,
          prowlarrConfigured: !!d.prowlarr,
          quality: label(d.qualityPreference),
          language: label(d.preferredLanguage),
          dailySweepTime: label(d.dailySweepTime),
        };
      }
    );
  }
  const rev = { sourceId, revision: positive };
  add(
    "source_enabled",
    "Enable or disable an installed source after approval. Requires current revision.",
    { ...rev, enabled: { type: "boolean" } },
    ["sourceId", "revision", "enabled"],
    (a) =>
      change({
        operation: "setEnabled",
        id: a.sourceId,
        rev: a.revision,
        enabled: a.enabled,
      }),
    true
  );
  add(
    "recheck",
    "Recheck and persist source health after approval. Use verify_source for read only.",
    { ...query, ...rev },
    ["sourceId", "revision", "query"],
    (a) => {
      const test = scope(a);
      return test
        ? change({
            operation: "recheck",
            id: a.sourceId,
            rev: a.revision,
            test,
          })
        : bad;
    },
    true
  );
  async function change(body) {
    const d = await request("sources", body, AbortSignal.timeout(45000));
    if (d.error) return d;
    if (d.ok !== true || !d.source) throw Error("Unknown source result");
    return {
      source: describe(d.source),
      check: d.check ? report(d.check) : null,
    };
  }
  // Connector URLs, credentials and package definitions come from a local
  // operator profile, never model input or a tool response.
  const profiles = JSON.parse(process.env.MEDIARY_SOURCE_PROFILES || "{}");
  const names = Object.keys(profiles).filter((k) =>
    /^[a-z0-9_-]{1,48}$/.test(k)
  );
  if (names.length && manage) {
    const profile = { type: "string", enum: names };
    add(
      "validate_source",
      "Validate a locally provisioned HTTP JSON source definition without installing.",
      { profile },
      ["profile"],
      async (a) => {
        const p = profiles[a.profile];
        if (p.kind !== "http-json" || !p.definition) return bad;
        const d = await request("discovery", {
          operation: "validate",
          definition: p.definition,
        });
        return d.error
          ? d
          : {
              definitions: d.definitions.map((s) => ({
                id: label(s.id),
                version: label(s.version),
                channels: labels(s.channels),
                samplesPassed: number(s.samplesPassed),
              })),
            };
      }
    );
    add(
      "install_source",
      "Install a provisioned source or replace its matching revision after approval.",
      { ...query, profile, revision: positive },
      ["profile", "query"],
      (a) => {
        const test = scope(a);
        const p = profiles[a.profile];
        if (
          !test ||
          !!a.sourceId !== !!a.revision ||
          !["connector", "http-json"].includes(p.kind)
        )
          return bad;
        return change({
          ...p,
          operation: "install",
          test,
          replace: a.sourceId ? { id: a.sourceId, rev: a.revision } : undefined,
        });
      },
      true
    );
  }
  const prefs = {
    qualityPreference: { type: "string", enum: ["high", "medium"] },
    dailySweepTime: {
      type: "string",
      pattern: "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$",
    },
    preferredLanguage: { type: "string", pattern: "^[a-zA-Z-]{2,16}$" },
  };
  add(
    "preferences",
    "Update quality, language or daily sweep time after approval. Does not edit secrets.",
    prefs,
    [],
    async (a) => {
      const keys = Object.keys(a);
      if (!keys.length) return bad;
      const d = await request("config", a, undefined, "PUT");
      if (d.error) return d;
      if (!keys.every((k) => d.updated.includes(k) && d.config?.[k] === a[k]))
        throw Error("Unknown settings");
      return { updated: keys };
    },
    true
  );
  add(
    "patrol",
    "Run a host-wide patrol after approval. Can trigger transfers across all tracked works.",
    {},
    [],
    async () => {
      const d = await request("patrol", {}, AbortSignal.timeout(90000));
      if (d.error) return d;
      return { skipped: label(d.skipped) || null, outcomes: d.outcomes.length };
    },
    true
  );
  if (admin && process.env.MEDIARY_ALLOW_WEB === "true") {
    const title = { type: identity.type, tmdbId: positive };
    const media = (a) => "/api/media/" + a.tmdbId;
    add(
      "identify",
      "Look up a title in Mediary and TMDB before choosing a movie or TV series.",
      { query: string },
      ["query"],
      async (a) => {
        if (!work(a)) return bad;
        const d = await cinema(
          base,
          "/api/search?" + new URLSearchParams({ q: a.query })
        );
        if (d.error) return d;
        return {
          providerFailed: !!d.providerError,
          truncated: d.external.length > 12,
          items: d.external.slice(0, 12).map((x) => ({
            tmdbId: number(x.tmdbId),
            title: label(x.title),
            type: label(x.mediaType),
            year: number(x.year),
            inLibrary: x.inLibrary === true,
            state: label(x.actionState),
          })),
        };
      }
    );
    const metadata = async (a) => {
      const d = await cinema(base, media(a) + "?t=" + a.type);
      if (d.error) return d;
      const v = d.view;
      if (
        Number(v.tmdbId) !== a.tmdbId ||
        !(v.kind === a.type || (a.type === "tv" && v.kind === "anime"))
      )
        return { error: "identity_mismatch" };
      return {
        tmdbId: a.tmdbId,
        type: v.kind,
        title: label(v.title),
        year: number(v.year),
        overview: label(v.overview),
        poster: !!v.posterPath,
        runtimeMinutes: number(d.runtimeMinutes ?? v.runtimeMinutes),
        state: label(v.state),
        acquiring: v.acquiring === true,
        subtitleCount: number(d.subtitleCount),
        subtitleSource: label(d.subtitleCapabilities?.availability),
        virtualEmby: d.virtualEmbyEnabled === true,
        indexedStreams: Object.keys(d.playbackTokens ?? {}).length,
      };
    };
    if (manage) registerLibrary({ add, identity, positive, string, metadata });
    add(
      "metadata",
      "Read a work's metadata, library status, subtitle availability and playback index. Does not test video playback.",
      title,
      ["type", "tmdbId"],
      metadata
    );
    add(
      "cinema",
      "Verify public virtual Emby discovery. This does not establish login or playback.",
      {},
      [],
      async () => {
        const d = await cinema(base, "/emby/System/Info/Public");
        return d.error ? d : { reachable: !!d.Id, version: label(d.Version) };
      }
    );
    add(
      "subtitle_search",
      "Search configured subtitle sources for a confirmed work. Never returns download URLs or credentials.",
      { ...identity, episode: positive },
      ["query", "type", "tmdbId"],
      async (a) => {
        if (!scope(a)) return bad;
        const params = new URLSearchParams({
          q: a.query,
          tmdbId: String(a.tmdbId),
          mediaType: a.type,
        });
        if (a.season) params.set("seasonNumber", String(a.season));
        if (a.episode) params.set("episodeNumber", String(a.episode));
        const d = await cinema(base, "/api/subtitles/assrt?" + params);
        if (d.error) return d;
        return {
          partial: !!d.warning,
          count: d.candidates.length,
          items: d.candidates.slice(0, 12).map((c) => ({
            title: label(c.title ?? c.name),
            language: label(c.lang),
            source: label(c.source),
          })),
        };
      }
    );
    const index = async (a, write) => {
      const d = await cinema(
        base,
        media(a) + "/playback-index",
        write ? { mediaType: a.type } : undefined
      );
      if (d.error) return d;
      const s = d.snapshot;
      return {
        status: label(s.status),
        scanned: number(s.scannedSeasons),
        failed: number(s.failedSeasons),
        indexed: number(s.indexedEpisodes),
      };
    };
    add(
      "index_status",
      "Read host playback calibration status. The snapshot may cover other works.",
      { tmdbId: positive },
      ["tmdbId"],
      (a) => index(a, false)
    );
    add(
      "index_title",
      "Start playback calibration for one tracked work after approval. Cannot import arbitrary files.",
      title,
      ["type", "tmdbId"],
      (a) => index(a, true),
      true
    );
  }
  return {
    tools,
    writes,
    has: (name) => handlers.has(name),
    run: (name, args) => handlers.get(name)(args),
  };
}
