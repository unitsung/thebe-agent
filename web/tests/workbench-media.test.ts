import { expect, it, vi } from "vitest";
import {
  appLink,
  paired,
  services,
  searchMedia,
} from "../admin/pages/resources/MediaQuery.ts";

it("discovers configured search providers and projects safe metadata without remote images, links or provider fields", async () => {
  const available = await services(async () => ({
    configured: { seerr: true, radarr: false, custom: true },
  }));
  expect(available).toEqual(["seerr"]);
  const api = vi.fn(async () => ({
    results: [
      {
        title: "A & B",
        year: 2026,
        mediaType: "tv",
        inLibrary: true,
        raw: { token: "private" },
        posterUrl: "https://private.invalid/poster",
        id: 42,
        overview: "private",
      },
      { title: "https://private.invalid/path", mediaType: "tv" },
      { title: "token=private", mediaType: "movie" },
    ],
  }));
  const result = await searchMedia(api, "seerr", "A & B");
  expect(api).toHaveBeenCalledExactlyOnceWith(
    "/v1/personal/arr/search?service=seerr&q=A%20%26%20B"
  );
  expect(result.items).toEqual([
    { title: "A & B", category: "tv", year: 2026, inLibrary: true },
  ]);
  expect(JSON.stringify(result)).not.toContain("private");
  await expect(
    searchMedia(api, "radarr", "https://u:p@example.test")
  ).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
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
