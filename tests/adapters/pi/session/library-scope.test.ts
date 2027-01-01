import { expect, it } from "vitest";
import { exclusiveLibrary } from "../../../../src/adapters/pi/session/media-check.ts";

it("recognizes an explicit single-library instruction outside the media title", () => {
  expect(
    exclusiveLibrary("这次只查 Emby 有没有《进击的巨人》，不要查别的库。")
  ).toBe("emby");
  expect(exclusiveLibrary("仅在 Jellyfin 里找《万神殿》")).toBe("jellyfin");
  expect(exclusiveLibrary("Only search Emby for this title")).toBe("emby");
});

it("does not pin an incidental or non-exclusive provider mention", () => {
  for (const text of [
    "查一下《只查 Emby》",
    "不只查 Emby",
    "只查 Emby 和 Jellyfin",
    "Emby 有问题，查一下库里有吗",
  ]) {
    expect(exclusiveLibrary(text)).toBeUndefined();
  }
});
