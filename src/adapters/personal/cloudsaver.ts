export type CloudSaverCloudType = "115" | "quark";

export type CloudSaverSearchResult = {
  title: string;
  description: string;
  imageUrl?: string;
  shareCode: string;
  receiveCode: string;
  cloudType: CloudSaverCloudType | "unknown";
  fileSize?: string;
  channel?: string;
  pubDate?: string;
  count: number;
};

export type CloudSaverSearchPage = {
  results: CloudSaverSearchResult[];
  hasMore: boolean;
  lastMessageId: string;
};

export type CloudSaverDoubanItem = {
  id: string;
  title: string;
  rate: string;
  cover?: string;
  url?: string;
  subtitle?: string;
  isNew?: boolean;
};

export type CloudSaverShareFile = {
  fileId: string;
  fileName: string;
  fileSize?: number;
  fileIdToken?: string;
  isFolder?: boolean;
};

export type CloudSaverFolder = {
  cid: string;
  name: string;
};

export class CloudSaverAdapter {
  private readonly baseUrl: string;
  private token: string;
  private readonly username?: string;
  private readonly password?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    baseUrl: string;
    token?: string;
    username?: string;
    password?: string;
    fetch?: typeof fetch;
  }) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.token = options.token?.trim() ?? "";
    this.username = options.username?.trim();
    this.password = options.password;
    this.fetchImpl = options.fetch ?? fetch;
  }

  private async login(): Promise<string> {
    if (!this.username || !this.password) {
      throw new Error("CloudSaver credentials or token are required");
    }
    const res = await this.fetchImpl(`${this.baseUrl}/api/user/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: this.username,
        password: this.password,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`CloudSaver login failed (${res.status})`);
    }
    const envelope = (await res.json()) as {
      success?: boolean;
      message?: string;
      data?: { token?: string };
    };
    const jwt = envelope.data?.token?.trim();
    if (envelope.success === false || !jwt) {
      throw new Error(envelope.message || "CloudSaver rejected credentials");
    }
    this.token = jwt;
    return jwt;
  }

  private async request<T>(
    path: string,
    init: { method?: string; body?: unknown; timeoutMs?: number } = {},
    retry = true
  ): Promise<T> {
    const authToken = this.token || (await this.login());
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${authToken}`,
        ...(init.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    });
    if (
      retry &&
      (res.status === 401 || res.status === 403) &&
      this.username &&
      this.password
    ) {
      this.token = "";
      return this.request<T>(path, init, false);
    }
    if (!res.ok) {
      throw new Error(`CloudSaver HTTP ${res.status}`);
    }
    const envelope = (await res.json()) as {
      success?: boolean;
      message?: string;
      data?: T;
    };
    if (envelope.success === false) {
      throw new Error(envelope.message || "CloudSaver request failed");
    }
    return envelope.data as T;
  }

  async search(
    keyword: string,
    lastMessageId?: string
  ): Promise<CloudSaverSearchPage> {
    const trimmed = keyword.trim();
    if (!trimmed) return { results: [], hasMore: false, lastMessageId: "" };
    const params = new URLSearchParams({ keyword: trimmed });
    if (lastMessageId?.trim()) {
      params.set("lastMessageId", lastMessageId.trim());
    }
    const data = await this.request<Record<string, unknown>>(
      `/api/search?${params.toString()}`,
      { timeoutMs: 60_000 }
    );
    return parseCloudSaverSearch(data);
  }

  async doubanHot(
    input: {
      type?: string;
      category?: string;
      api?: string;
      limit?: number;
    } = {}
  ): Promise<CloudSaverDoubanItem[]> {
    const params = new URLSearchParams({
      type: input.type ?? "全部",
      category: input.category ?? "热门",
      api: input.api ?? "movie",
      limit: String(Math.max(1, Math.min(50, input.limit ?? 30))),
    });
    const data = await this.request<{ items?: unknown[] }>(
      `/api/douban/hot?${params.toString()}`
    );
    const items = Array.isArray(data?.items) ? data.items : [];
    return items
      .filter((item): item is Record<string, unknown> =>
        Boolean(item && typeof item === "object")
      )
      .map((row) => {
        const pic = row.pic as { normal?: string; large?: string } | undefined;
        const rating = row.rating as { value?: number } | undefined;
        const rate =
          typeof rating?.value === "number"
            ? Number.isInteger(rating.value)
              ? String(rating.value)
              : rating.value.toFixed(1)
            : typeof row.rate === "string"
              ? row.rate
              : "";
        return {
          id: String(row.id ?? row.title ?? ""),
          title: String(row.title ?? ""),
          rate,
          ...(pic?.normal || pic?.large || typeof row.cover === "string"
            ? { cover: String(pic?.normal ?? pic?.large ?? row.cover) }
            : {}),
          ...(typeof (row.url ?? row.uri) === "string"
            ? { url: String(row.url ?? row.uri) }
            : {}),
          ...(typeof (row.card_subtitle ?? row.cardSubtitle) === "string"
            ? { subtitle: String(row.card_subtitle ?? row.cardSubtitle) }
            : {}),
          ...(typeof (row.is_new ?? row.isNew) === "boolean"
            ? { isNew: Boolean(row.is_new ?? row.isNew) }
            : {}),
        };
      })
      .filter((item) => item.title || item.id);
  }

  async shareInfo(input: {
    cloudType: CloudSaverCloudType;
    shareCode: string;
    receiveCode?: string;
  }): Promise<{ files: CloudSaverShareFile[]; receiveCode: string }> {
    const params = new URLSearchParams({
      shareCode: input.shareCode.trim(),
      receiveCode: (input.receiveCode ?? "").trim(),
    });
    const endpoint =
      input.cloudType === "115"
        ? `/api/cloud115/share-info?${params.toString()}`
        : `/api/quark/share-info?${params.toString()}`;
    const data = await this.request<{
      list?: Array<Record<string, unknown>>;
      stoken?: string;
      receiveCode?: string;
    }>(endpoint);
    const files: CloudSaverShareFile[] = (data?.list ?? [])
      .map((row) => ({
        fileId: String(row.fileId ?? row.fid ?? ""),
        fileName: String(row.fileName ?? row.name ?? ""),
        ...(typeof (row.fileSize ?? row.size) === "number"
          ? { fileSize: Number(row.fileSize ?? row.size) }
          : {}),
        ...(typeof (row.fileIdToken ?? row.shareFidToken) === "string"
          ? { fileIdToken: String(row.fileIdToken ?? row.shareFidToken) }
          : {}),
        ...(typeof row.isFolder === "boolean"
          ? { isFolder: row.isFolder }
          : {}),
      }))
      .filter((f) => f.fileId.length > 0);
    const resolvedReceiveCode =
      input.cloudType === "quark"
        ? data?.stoken?.trim() ||
          data?.receiveCode?.trim() ||
          input.receiveCode ||
          ""
        : (input.receiveCode ?? "");
    return { files, receiveCode: resolvedReceiveCode };
  }

  async listFolders(
    cloudType: CloudSaverCloudType,
    parentCid = "0"
  ): Promise<CloudSaverFolder[]> {
    const cid = parentCid.trim() || "0";
    const endpoint =
      cloudType === "quark"
        ? `/api/quark/folders?parentCid=${encodeURIComponent(cid)}`
        : `/api/cloud115/folders?parentCid=${encodeURIComponent(cid)}`;
    const data = await this.request<{ items?: Array<Record<string, unknown>> }>(
      endpoint
    );
    return (data?.items ?? [])
      .map((row) => ({
        cid: String(row.cid ?? row.fileId ?? row.fid ?? "").trim(),
        name: String(row.name ?? row.fileName ?? "").trim(),
      }))
      .filter((item) => item.cid.length > 0)
      .map((item) => ({ cid: item.cid, name: item.name || item.cid }));
  }

  async saveShare(input: {
    cloudType: CloudSaverCloudType;
    shareCode: string;
    receiveCode: string;
    folderId: string;
    files: CloudSaverShareFile[];
  }): Promise<{ ok: true }> {
    const folderId = input.folderId.trim();
    if (!folderId) throw new Error("Target folderId is required");
    if (input.cloudType === "quark" && folderId === "0") {
      throw new Error("Quark cannot save to root folder; pick a subfolder");
    }
    const validFiles = input.files.filter((f) => f.fileId.trim().length > 0);
    if (validFiles.length === 0) {
      throw new Error("No files selected to save");
    }
    const fids = validFiles.map((f) => f.fileId.trim());
    if (input.cloudType === "115") {
      await this.request("/api/cloud115/save", {
        method: "POST",
        body: {
          shareCode: input.shareCode,
          receiveCode: input.receiveCode,
          fileId: fids[0],
          folderId,
          fids,
        },
        timeoutMs: 60_000,
      });
      return { ok: true };
    }
    const fidTokens = validFiles.map((f) => (f.fileIdToken ?? "").trim());
    if (fidTokens.some((t) => !t)) {
      throw new Error("Missing Quark shareFidToken; refresh share info first");
    }
    await this.request("/api/quark/save", {
      method: "POST",
      body: {
        fids,
        fidTokens,
        folderId,
        shareCode: input.shareCode,
        receiveCode: input.receiveCode,
      },
      timeoutMs: 60_000,
    });
    return { ok: true };
  }
}

export function parseCloudShareLink(link: string): {
  shareCode: string;
  receiveCode: string;
  cloudType: CloudSaverCloudType;
} | null {
  const m115 = link.match(
    /(?:115|anxia|115cdn)\.com\/s\/([^?]+)(?:\?password=([^&#]+))?/i
  );
  if (m115?.[1]) {
    return {
      shareCode: m115[1],
      receiveCode: m115[2] ?? "",
      cloudType: "115",
    };
  }
  const mQuark = link.match(/pan\.quark\.cn\/s\/([a-zA-Z0-9]+)/i);
  if (mQuark?.[1]) {
    return {
      shareCode: mQuark[1],
      receiveCode: "",
      cloudType: "quark",
    };
  }
  return null;
}

function parseCloudSaverSearch(
  data: Record<string, unknown> | undefined
): CloudSaverSearchPage {
  if (!data) return { results: [], hasMore: false, lastMessageId: "" };
  if (Array.isArray(data.results)) {
    const mapped: CloudSaverSearchResult[] = [];
    for (const item of data.results) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const shareCode = typeof rec.shareCode === "string" ? rec.shareCode : "";
      if (!shareCode) continue;
      mapped.push({
        title: cleanHtml(String(rec.title ?? "")),
        description: cleanHtml(String(rec.description ?? "")),
        ...(typeof rec.image === "string" && rec.image
          ? { imageUrl: rec.image }
          : {}),
        shareCode,
        receiveCode: typeof rec.receiveCode === "string" ? rec.receiveCode : "",
        cloudType: normalizeCloudType(String(rec.cloudType ?? "")),
        ...(typeof rec.fileSize === "string" && rec.fileSize
          ? { fileSize: rec.fileSize }
          : {}),
        ...(typeof rec.channel === "string" && rec.channel
          ? { channel: rec.channel }
          : {}),
        ...(typeof rec.pubDate === "string" && rec.pubDate
          ? { pubDate: rec.pubDate }
          : {}),
        count: typeof rec.count === "number" ? rec.count : 1,
      });
    }
    return {
      results: mergeByShareCode(mapped),
      hasMore: Boolean(data.hasMore),
      lastMessageId: String(data.lastMessageId ?? data.nextMessageId ?? ""),
    };
  }

  const channels = (
    Array.isArray(data.channels)
      ? data.channels
      : Array.isArray(data.rawChannels)
        ? data.rawChannels
        : []
  ) as Array<Record<string, unknown>>;

  const raw: CloudSaverSearchResult[] = [];
  let hasMore = false;
  let lastMessageId = "";
  for (const channel of channels) {
    if (channel.hasMore === true) {
      hasMore = true;
      lastMessageId = String(channel.nextMessageId ?? lastMessageId);
    }
    const list = Array.isArray(channel.list) ? channel.list : [];
    const channelInfo = channel.channelInfo as { name?: string } | undefined;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const title = cleanHtml(String(row.title ?? ""));
      const description = cleanHtml(
        String(row.content ?? row.description ?? "")
      );
      const links = Array.isArray(row.cloudLinks) ? row.cloudLinks : [];
      for (const link of links) {
        const linkStr =
          typeof link === "string"
            ? link
            : typeof (link as { link?: unknown })?.link === "string"
              ? String((link as { link: string }).link)
              : "";
        const cloudRaw =
          typeof link === "object" && link !== null
            ? String((link as { cloudType?: unknown }).cloudType ?? "")
            : "";
        const parsed = linkStr ? parseCloudShareLink(linkStr) : null;
        if (!parsed) continue;
        raw.push({
          title,
          description,
          ...(typeof row.image === "string" && row.image
            ? { imageUrl: row.image }
            : {}),
          shareCode: parsed.shareCode,
          receiveCode: parsed.receiveCode,
          cloudType:
            normalizeCloudType(cloudRaw) !== "unknown"
              ? normalizeCloudType(cloudRaw)
              : parsed.cloudType,
          ...(extractFileSize(description)
            ? { fileSize: extractFileSize(description) }
            : {}),
          channel: String(row.channel ?? channelInfo?.name ?? ""),
          pubDate: String(row.pubDate ?? ""),
          count: 1,
        });
        break;
      }
    }
  }
  return {
    results: mergeByShareCode(raw),
    hasMore,
    lastMessageId,
  };
}

function mergeByShareCode(
  items: CloudSaverSearchResult[]
): CloudSaverSearchResult[] {
  const map = new Map<string, CloudSaverSearchResult>();
  for (const item of items) {
    const existing = map.get(item.shareCode);
    if (existing) {
      existing.count += 1;
      if (!existing.imageUrl && item.imageUrl) {
        existing.imageUrl = item.imageUrl;
      }
      if (!existing.fileSize && item.fileSize) {
        existing.fileSize = item.fileSize;
      }
    } else {
      map.set(item.shareCode, { ...item });
    }
  }
  return [...map.values()];
}

function normalizeCloudType(raw: string): CloudSaverCloudType | "unknown" {
  const lower = raw.trim().toLowerCase();
  if (lower.includes("115")) return "115";
  if (lower.includes("quark")) return "quark";
  return "unknown";
}

function cleanHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, "")
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFileSize(text: string): string | undefined {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
  return m ? `${m[1]} ${m[2]!.toUpperCase()}` : undefined;
}
