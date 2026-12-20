import { describe, expect, it, vi } from "vitest";
import { QBittorrentDownloadProvider } from "../../../../src/plugins/storage/qbittorrent/downloads.ts";
import {
  availablePipelineTools,
  createPipelineTools,
} from "../../../../src/agent/tools/pipeline-tools.ts";
import { PIPELINE_WRITE_TOOL_NAMES } from "../../../../src/agent/capabilities/pipeline/interface.ts";

const hash = "a".repeat(40);

function qbit() {
  const calls: Array<{ url: string; body?: string }> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? String(init.body) : undefined });
    if (url.endsWith("auth/login"))
      return new Response("Ok.", {
        headers: { "set-cookie": "SID=s; Path=/" },
      });
    if (url.includes("torrents/add")) return new Response("Ok.");
    if (url.includes("torrents/info"))
      return Response.json([
        {
          hash,
          name: "Movie",
          state: "stalledUP",
          progress: 1,
          size: 10,
          content_path: "/dl/Movie",
          save_path: "/dl",
          added_on: 100,
          completion_on: 200,
        },
        {
          hash: "b".repeat(40),
          name: "Show",
          state: "downloading",
          progress: 0.4,
          dlspeed: 5,
          eta: 30,
        },
        { hash: "bad" },
      ]);
    return new Response("");
  });
  return {
    calls,
    provider: new QBittorrentDownloadProvider({
      baseUrl: "https://q.example/",
      username: "u",
      password: "p",
      fetch: fetchImpl,
    }),
  };
}

describe("qBittorrent session recovery", () => {
  function expiringSession() {
    let logins = 0;
    const writes: string[] = [];
    const provider = new QBittorrentDownloadProvider({
      baseUrl: "https://torrent.example/",
      username: "owner",
      password: "test",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/auth/login"))
          return new Response("Ok.", {
            headers: { "set-cookie": `SID=${++logins}; Path=/` },
          });
        if (path.endsWith("/torrents/info")) {
          if (new Headers(init?.headers).get("cookie") === "SID=1")
            return new Response(null, { status: 403 });
          return Response.json([{ hash, state: "downloading", progress: 0.5 }]);
        }
        writes.push(path);
        return new Response(null, { status: 401 });
      },
    });
    return { provider, writes, logins: () => logins };
  }

  it("renews an expired read session but never retries a guarded write", async () => {
    const { provider, writes, logins } = expiringSession();
    await expect(
      provider.remove([hash], false, () => {})
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(logins()).toBe(2);
    expect(writes).toEqual(["/api/v2/torrents/delete"]);
  });

  it("honors a denied write after refreshing the session", async () => {
    const { provider, writes } = expiringSession();
    await expect(
      provider.remove([hash], false, (items) => {
        if (!items) throw new Error("approval expired");
      })
    ).rejects.toThrow("approval expired");
    expect(writes).toEqual([]);
  });

  it("recovers after a failed login and shares one login across parallel reads", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input).endsWith("auth/login")
        ? new Response("Ok.", { headers: { "set-cookie": "SID=renewed" } })
        : Response.json([])
    );
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const provider = new QBittorrentDownloadProvider({
      baseUrl: "https://torrent.example",
      username: "owner",
      password: "test",
      fetch,
    });
    await expect(provider.list({})).rejects.toMatchObject({
      code: "UNREACHABLE",
    });
    await Promise.all([provider.list({}), provider.list({})]);
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith("auth/login"))
    ).toHaveLength(2);
  });
});

describe("qBittorrent downloads", () => {
  it("adds sources with save path and category and rejects unsafe schemes", async () => {
    const { provider, calls } = qbit();
    expect(
      await provider.add({
        urls: ["magnet:?xt=urn:btih:abc"],
        savePath: "/media/in",
        category: "movies",
        paused: true,
      })
    ).toEqual({ submitted: 1, engine: "qbittorrent" });
    const add = calls.find((call) => call.url.includes("torrents/add"))!;
    expect(add.body).toContain("savepath=%2Fmedia%2Fin");
    expect(add.body).toContain("category=movies");
    await expect(
      provider.add({ urls: ["file:///etc/passwd"] })
    ).rejects.toThrow("Unsupported");
  });

  it("maps list rows into states and drops invalid hashes", async () => {
    const { provider } = qbit();
    const rows = await provider.list({ filter: "all" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      hash,
      state: "seeding",
      progress: 1,
      contentPath: "/dl/Movie",
    });
    expect(rows[1]).toMatchObject({
      state: "downloading",
      progress: 0.4,
      etaSeconds: 30,
    });
    await expect(provider.get("nope")).rejects.toThrow("Invalid torrent hash");
  });
});

describe("qBittorrent pause and resume", () => {
  function qbitControl(version: string, known: string[] = [hash]) {
    const calls: Array<{ url: string; body?: string }> = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.endsWith("auth/login"))
        return new Response("Ok.", {
          headers: { "set-cookie": "SID=s; Path=/" },
        });
      if (url.endsWith("app/version")) return new Response(version);
      if (url.includes("torrents/info"))
        return Response.json(
          known.map((value) => ({
            hash: value,
            name: "T",
            state: "downloading",
            progress: 0.1,
          }))
        );
      return new Response("");
    });
    const provider = new QBittorrentDownloadProvider({
      baseUrl: "https://q.example/",
      username: "u",
      password: "p",
      fetch: fetchImpl,
    });
    const actions = () =>
      calls
        .filter((call) => /torrents\/(stop|start|pause|resume)$/.test(call.url))
        .map((call) => ({
          path: call.url.split("/api/v2/")[1],
          body: call.body,
        }));
    return { provider, calls, actions };
  }

  it("uses stop and start on qBittorrent 5", async () => {
    const { provider, actions } = qbitControl("v5.0.1");
    await provider.pause([hash]);
    await provider.resume([hash.toUpperCase()]);
    expect(actions()).toEqual([
      { path: "torrents/stop", body: `hashes=${hash}` },
      { path: "torrents/start", body: `hashes=${hash}` },
    ]);
  });

  it("uses pause and resume on qBittorrent 4 and reads the version once", async () => {
    const { provider, actions, calls } = qbitControl("v4.6.7");
    await provider.pause([hash]);
    await provider.resume([hash]);
    expect(actions().map((action) => action.path)).toEqual([
      "torrents/pause",
      "torrents/resume",
    ]);
    expect(
      calls.filter((call) => call.url.endsWith("app/version"))
    ).toHaveLength(1);
  });

  it("joins several hashes once, without duplicates", async () => {
    const other = "b".repeat(40);
    const { provider, actions } = qbitControl("v5.0.0", [hash, other]);
    await provider.pause([hash, other, hash]);
    expect(actions()).toEqual([
      { path: "torrents/stop", body: `hashes=${hash}%7C${other}` },
    ]);
  });

  it("rejects unknown, malformed, and oversized requests without sending an action", async () => {
    const { provider, actions } = qbitControl("v5.0.0");
    await expect(provider.pause(["c".repeat(40)])).rejects.toThrow(
      "Unknown torrent: cccccccc"
    );
    await expect(provider.resume([hash, "d".repeat(40)])).rejects.toThrow(
      "Unknown torrent: dddddddd"
    );
    await expect(provider.pause(["nope"])).rejects.toThrow(
      "Invalid torrent hash"
    );
    await expect(provider.pause([])).rejects.toThrow("between 1 and 20");
    await expect(
      provider.pause(
        Array.from({ length: 21 }, (_, index) =>
          index.toString(16).padStart(40, "0")
        )
      )
    ).rejects.toThrow("between 1 and 20");
    expect(actions()).toEqual([]);
  });

  it("only offers provider controls and refuses direct hashes without a session approval", async () => {
    const base = { service: "q", add: vi.fn(), list: vi.fn(), get: vi.fn() };
    expect(availablePipelineTools({ downloads: base })).not.toContain(
      "download_pause"
    );
    const downloads = { ...base, pause: vi.fn(), resume: vi.fn() };
    const tools = createPipelineTools(
      { downloads },
      { policy: { allow: () => ({ ok: true }) } as any, callerId: "c" }
    );
    for (const name of ["download_pause", "download_resume"]) {
      expect(PIPELINE_WRITE_TOOL_NAMES).toContain(name);
      const tool = tools.find((item) => item.name === name)!;
      const result = await tool.execute("1", { hashes: [hash] });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).not.toContain(hash);
    }
    expect(downloads.pause).not.toHaveBeenCalled();
    expect(downloads.resume).not.toHaveBeenCalled();
  });
});

describe("qBittorrent delete", () => {
  function qbitDelete(known: string[] = [hash]) {
    const calls: Array<{ url: string; body?: string }> = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.endsWith("auth/login"))
        return new Response("Ok.", {
          headers: { "set-cookie": "SID=s; Path=/" },
        });
      if (url.includes("torrents/info"))
        return Response.json(
          known.map((value) => ({
            hash: value,
            name: "T",
            state: "downloading",
            progress: 0.1,
          }))
        );
      return new Response("");
    });
    const provider = new QBittorrentDownloadProvider({
      baseUrl: "https://q.example/",
      username: "u",
      password: "p",
      fetch: fetchImpl,
    });
    const deletes = () =>
      calls
        .filter((call) => call.url.endsWith("torrents/delete"))
        .map((call) => call.body);
    return { provider, deletes };
  }

  it("sends deleteFiles exactly as stated", async () => {
    const { provider, deletes } = qbitDelete();
    await provider.remove([hash], false);
    await provider.remove([hash], true);
    expect(deletes()).toEqual([
      `hashes=${hash}&deleteFiles=false`,
      `hashes=${hash}&deleteFiles=true`,
    ]);
  });

  it("rejects unknown and malformed hashes without deleting anything", async () => {
    const { provider, deletes } = qbitDelete();
    await expect(provider.remove(["c".repeat(40)], true)).rejects.toThrow(
      "Unknown torrent: cccccccc"
    );
    await expect(provider.remove(["nope"], true)).rejects.toThrow(
      "Invalid torrent hash"
    );
    await expect(provider.remove([], false)).rejects.toThrow(
      "between 1 and 20"
    );
    expect(deletes()).toEqual([]);
  });

  it("only offers deletion with provider support and keeps the tool policy gate", async () => {
    const base = { service: "q", add: vi.fn(), list: vi.fn(), get: vi.fn() };
    expect(availablePipelineTools({ downloads: base })).not.toContain(
      "download_delete"
    );
    const downloads = { ...base, remove: vi.fn() };
    expect(PIPELINE_WRITE_TOOL_NAMES).toContain("download_delete");
    const deny = { allow: () => ({ ok: false, reason: "blocked" }) } as any;
    const blocked = createPipelineTools(
      { downloads },
      { policy: deny, callerId: "c" }
    ).find((item) => item.name === "download_delete")!;
    await expect(
      blocked.execute("4", { hashes: [hash], deleteFiles: true })
    ).rejects.toThrow("blocked");
    expect(downloads.remove).not.toHaveBeenCalled();
  });
});
