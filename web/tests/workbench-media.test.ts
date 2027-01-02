import { describe, expect, it, vi } from "vitest";
import type { AdminApi, Json } from "../admin/shared/types.ts";
import {
  Unconfirmed,
  availableSources,
  download,
  downloadMusic,
  saveShare,
  searchDrive,
  searchLibrary,
  searchMusic,
  searchTorrents,
} from "../admin/pages/media/media-client.ts";
import { appLink, paired } from "../admin/pages/media/MediaQuery.ts";

describe("media center client", () => {
  it("offers only the services this Core has configured", async () => {
    const api: AdminApi = async (path) =>
      path === "/v1/personal/status"
        ? { configured: { seerr: true, radarr: false, custom: true } }
        : { configured: { prowlarr: true, cloudsaver: false, sqmusic: true } };
    expect(await availableSources(api)).toEqual({
      libraries: ["seerr"],
      torrent: true,
      mediary: false,
      drive: false,
      music: true,
    });
  });

  it("projects library results without server links and returns the raw item for adding", async () => {
    const api = vi.fn(async () => ({
      results: [
        {
          title: "A & B",
          year: 2026,
          mediaType: "tv",
          inLibrary: true,
          posterUrl: "https://private.invalid/poster",
          overview: "private",
          raw: { tvdbId: 7 },
        },
      ],
    }));
    const [row] = await searchLibrary(api, "sonarr", "A & B");
    expect(api).toHaveBeenCalledExactlyOnceWith(
      "/v1/personal/arr/search?service=sonarr&q=A%20%26%20B"
    );
    expect(row).toEqual({
      title: "A & B",
      year: 2026,
      mediaType: "tv",
      inLibrary: true,
      item: { tvdbId: 7 },
    });
  });

  it("strips links from release names and reports a failed indexer instead of an empty result", async () => {
    const [row] = await searchTorrents(
      async () => ({
        prowlarr: [
          {
            title: "Dune.2160p https://site.invalid/?token=x",
            downloadUrl: "magnet:?xt=urn:btih:dune",
            sizeBytes: 5,
          },
          { title: "No link" },
        ],
        errors: {},
      }),
      "dune"
    );
    expect(row).toMatchObject({ title: "Dune.2160p", size: 5 });
    await expect(
      searchTorrents(
        async () => ({ prowlarr: [], errors: { prowlarr: "timed out" } }),
        "dune"
      )
    ).rejects.toThrow("timed out");
  });

  it("treats a response without a receipt as unconfirmed", async () => {
    await expect(
      download(async () => ({ ok: true, submitted: 0 }), "aria2", "magnet:?x")
    ).rejects.toThrow(Unconfirmed);
    await expect(
      download(async () => ({ ok: true, submitted: 1 }), "aria2", "magnet:?x")
    ).resolves.toBeUndefined();
  });

  it("saves only the picked share files with the receive code the share confirmed", async () => {
    const writes: unknown[] = [];
    const api: AdminApi = async (path, method, body) => {
      if (method === "POST") {
        writes.push({ path, body });
        return { ok: true };
      }
      return {
        cloudsaver: [
          { title: "Film", shareCode: "s", receiveCode: "a", cloudType: "115" },
          { title: "Other drive", shareCode: "t", cloudType: "unknown" },
        ],
      };
    };
    const shares = await searchDrive(api, "film");
    expect(shares).toHaveLength(1);
    await saveShare(
      api,
      shares[0]!,
      {
        receiveCode: "b",
        files: [
          { fileId: "1", name: "one", fileName: "one" } as never,
          { fileId: "2", name: "two", fileName: "two" } as never,
        ],
      },
      ["2"],
      "9"
    );
    expect((writes[0] as { body: Json }).body).toEqual({
      cloudType: "115",
      shareCode: "s",
      receiveCode: "b",
      folderId: "9",
      files: [{ fileId: "2", fileName: "two" }],
    });
  });

  it("queues the searched record and says whether SQMusic lists it yet", async () => {
    const [song] = await searchMusic(
      async () => ({
        sqmusic: {
          items: {
            songs: [
              {
                id: "s1",
                name: "稻香",
                artists: ["周杰伦"],
                qualities: ["FLAC"],
              },
            ],
          },
        },
      }),
      "kw",
      "song",
      "稻香"
    );
    const api = vi.fn(async () => ({ ok: true, result: { verified: false } }));
    expect(await downloadMusic(api, song!, "FLAC")).toBe(false);
    expect(api).toHaveBeenCalledExactlyOnceWith(
      "/v1/resources/sqmusic/download",
      "POST",
      {
        plugin: "kw",
        id: "s1",
        query: "稻香",
        kind: "song",
        quality: "FLAC",
      }
    );
  });
});

it("uses fixed category links and requires a current iOS registration", async () => {
  expect(appLink("tv")).toBe("thebe://library?category=tv");
  expect(appLink("downloads")).toBe("thebe://downloads/list");
  expect(() => appLink("movies&token=secret" as "tv")).toThrow();
  const device = { registrationId: "sample", platform: "ios" };
  expect(
    await paired(async () => ({
      devices: [{ ...device, revocation: "pending" }],
    }))
  ).toBe(false);
  expect(await paired(async () => ({ devices: [device] }))).toBe(true);
  expect(await paired(async () => ({ devices: [] }))).toBe(false);
});
