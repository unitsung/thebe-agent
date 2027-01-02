import type { AdminApi, Json } from "../../shared/types.ts";
import { field, string } from "../tasks/catalog.ts";
import { Changed, safe, UnknownResult } from "./errors.ts";

export type SettingsTab = "storage" | "integrations";
type Secret = "apiKey" | "token" | "secret" | "password";
export const masks: Record<Secret, string> = {
  apiKey: "hasApiKey",
  token: "hasToken",
  secret: "hasSecret",
  password: "hasPassword",
};
export type Key = Secret | "username" | "tokenId";
const credentials: Key[] = ["username", "password"];
const tokenOrLogin: Key[] = [...credentials, "token"];
// Only show single-service forms advertised by the running Core.
const settings: Record<string, Key[]> = {
  mediary: ["token", "password"],
  cloudsaver: tokenOrLogin,
  qbittorrent: credentials,
  aria2: ["secret"],
  prowlarr: ["apiKey"],
  webSearch: [],
  sqmusic: credentials,
  netease: [],
  autobangumi: tokenOrLogin,
  qmediasync: tokenOrLogin,
  quarkAutoSave: ["token"],
  radarr: ["apiKey"],
  sonarr: ["apiKey"],
  seerr: ["apiKey"],
  proxmox: ["tokenId", "apiKey"],
  portainer: ["apiKey"],
  beszel: ["apiKey"],
  unifi: ["apiKey"],
  pihole: ["apiKey"],
  adguard: credentials,
};
export const storageFields: Record<string, Key[]> = {
  local: [],
  webdav: tokenOrLogin,
  openlist: ["token"],
};
export type Connection = {
  id: string;
  type: string;
  source: string;
  address: string;
  roots: string[];
  username: string;
  tokenId: string;
  stored: Key[];
  fields: Key[];
  needsRestart: boolean;
};
function endpoint(value: string) {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !safe(value)
    )
      return;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return;
  }
}
function connection(
  data: Json,
  id: string,
  type: string,
  source: string,
  fields: Key[],
  needsRestart = false
): Connection {
  if (!id || id !== safe(id)) throw new Changed();
  const url = string(data.baseUrl ?? data.url ?? data.endpoint);
  const address = endpoint(url);
  if (url && !address) throw new Changed();
  const roots = Array.isArray(data.roots)
    ? data.roots.map((root) => {
        if (!safe(root) || root !== safe(root)) throw new Changed();
        return string(root);
      })
    : [];
  if (type === "local" && !roots.length) throw new Changed();
  return {
    id,
    type,
    source,
    address: address ?? "",
    roots,
    username: safe(data.username),
    tokenId: safe(data.tokenId),
    fields,
    needsRestart,
    stored: fields.filter(
      (key) => Object.hasOwn(masks, key) && data[masks[key as Secret]] === true
    ),
  };
}
export async function configuration(api: AdminApi, tab: SettingsTab) {
  const data = await api("/v1/settings/" + tab);
  const items: Connection[] = [];
  if (tab === "storage") {
    if (!Array.isArray(data.backends)) throw new Changed();
    for (const raw of data.backends) {
      const item = field(raw),
        type = string(item.type);
      if (!Object.hasOwn(storageFields, type)) throw new Changed();
      items.push(
        connection(
          item,
          string(item.id),
          type,
          string(data.source),
          storageFields[type]!
        )
      );
    }
  } else {
    const sources = field(data.serviceSources);
    const services = field(data.services);
    for (const [id, fields] of Object.entries(settings)) {
      const source = string(sources[id]);
      if (!["config", "env", "none"].includes(source)) continue;
      items.push(
        connection(
          field(services[id]),
          id,
          id,
          source,
          fields,
          field(data.hotReload)[id] !== true
        )
      );
    }
  }
  return {
    tab,
    items,
    revision: string(data.revision),
    defaultId: string(data.default),
    writable:
      !!string(data.revision) &&
      Array.isArray(data.issues) &&
      !data.issues.length &&
      (tab !== "storage" || ["none", "config"].includes(string(data.source))),
    environment: data.source === "env",
  };
}
export type Config = Awaited<ReturnType<typeof configuration>>;
export type Draft = Record<string, string>;
function body(item: Connection, tab: SettingsTab, changes: Draft = {}) {
  const payload: Json =
    tab === "storage" ? { id: item.id, type: item.type } : {};
  if (item.type === "local") {
    if (
      !item.roots.length ||
      item.roots.some(
        (root) =>
          !root.startsWith("/") ||
          root.split("/").includes("..") ||
          root !== safe(root)
      )
    )
      throw new Changed();
    return { ...payload, roots: item.roots };
  }
  const url = endpoint(item.address);
  if (!url) throw new Changed();
  payload[
    item.type === "webSearch"
      ? "endpoint"
      : item.type === "webdav"
        ? "url"
        : "baseUrl"
  ] = url;
  for (const key of item.fields) {
    const value =
      changes[key]?.trim() ||
      (key === "username" || key === "tokenId" ? item[key] : "");
    if (value) payload[key] = value;
  }
  return payload;
}
export type Edit = "save" | "delete" | "default";
export function configPatch(
  config: Config,
  item: Connection,
  action: Edit,
  changes: Draft = {},
  create = false
) {
  const { tab, items, revision } = config;
  const old = items.find((row) => row.id === item.id);
  if (
    !config.writable ||
    (create
      ? !!old || action !== "save" || tab !== "storage"
      : !old || old.type !== item.type || old.source === "env")
  )
    throw new Changed();
  if (
    action === "save" &&
    old?.address &&
    old.address !== endpoint(item.address) &&
    old.stored.some((key) => !changes[key]?.trim())
  )
    throw new Changed();
  if (tab === "integrations") {
    if (!Object.hasOwn(settings, item.id) || action === "default")
      throw new Changed();
    return {
      revision,
      services: {
        [item.id]: action === "delete" ? null : body(item, tab, changes),
      },
    };
  }
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(item.id) ||
    !Object.hasOwn(storageFields, item.type)
  )
    throw new Changed();
  if (create && item.type === "openlist" && !changes.token?.trim())
    throw new Changed();
  const backends = items.flatMap((row) =>
    row.id !== item.id || action === "default"
      ? [body(row, tab)]
      : action === "delete"
        ? []
        : [body(item, tab, changes)]
  );
  if (create) backends.push(body(item, tab, changes));
  return {
    revision,
    backends,
    ...(action === "default"
      ? { default: item.id }
      : action === "delete" && config.defaultId === item.id
        ? { default: null }
        : {}),
  };
}
export async function applyConfig(
  api: AdminApi,
  config: Config,
  item: Connection,
  action: Edit,
  changes: Draft,
  create: boolean
) {
  const payload = configPatch(config, item, action, changes, create);
  const saved = await api("/v1/settings/" + config.tab, "PUT", payload);
  if (!string(saved.revision)) throw new UnknownResult();
  if (config.tab === "storage") {
    if (
      !Array.isArray(saved.backends) ||
      saved.backends.some((row) => field(row).id === item.id) !==
        (action !== "delete") ||
      (action === "default" && saved.default !== item.id)
    )
      throw new UnknownResult();
  } else {
    const source = string(field(saved.serviceSources)[item.id]);
    if (
      action === "delete"
        ? !["none", "env"].includes(source)
        : source !== "config"
    )
      throw new UnknownResult();
  }
  return saved.restartRequired === true;
}
/** Save the address of newly found services, without credentials. */
export async function addServices(
  api: AdminApi,
  config: Config,
  found: { service: string; url: string }[]
) {
  const services: Json = {};
  for (const { service, url } of found) {
    const item = config.items.find((row) => row.id === service);
    if (item?.source !== "none" || services[service]) continue;
    const address = endpoint(url);
    if (!address) throw new Changed();
    services[service] = { baseUrl: address };
  }
  const ids = Object.keys(services);
  if (!config.writable || !ids.length) throw new Changed();
  const saved = await api("/v1/settings/integrations", "PUT", {
    revision: config.revision,
    services,
  });
  const sources = field(saved.serviceSources);
  if (!string(saved.revision) || ids.some((id) => sources[id] !== "config"))
    throw new UnknownResult();
  return saved.restartRequired === true;
}
export async function testConfig(
  api: AdminApi,
  config: Config,
  item: Connection
) {
  const data = await api(
    "/v1/settings/" + config.tab + "/test",
    "POST",
    config.tab === "storage" ? { id: item.id } : { service: item.id }
  );
  if (
    config.tab === "integrations"
      ? data.service !== item.id
      : !Array.isArray(data.results) ||
        data.results.length !== 1 ||
        field(data.results[0]).id !== item.id
  )
    throw new UnknownResult();
  return data.ok === true;
}
