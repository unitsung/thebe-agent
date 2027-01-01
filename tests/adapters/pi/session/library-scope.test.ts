import { expect, it } from "vitest";
import { episodeReceiptTarget } from "../../../../src/adapters/pi/session/episode-title.ts";

it("uses an explicit episode receipt even before a local checkpoint exists", () => {
  const target = { intent: "receipt", query: "万神殿", season: 1, episode: 7 };
  expect(
    episodeReceiptTarget("核对《万神殿》第一季第7集之前的补集回执和字幕情况")
  ).toEqual(target);
  expect(episodeReceiptTarget("《万神殿》S01E07 补集进度")).toEqual(target);
  expect(episodeReceiptTarget("继续上次补集回执的核对")).toBeUndefined();
  expect(
    episodeReceiptTarget("《万神殿》S01E07 和 S02E07 的补集回执")
  ).toBeUndefined();
});
import {
  exclusiveLibrary,
  namedRecovery,
} from "../../../../src/adapters/pi/session/media-check.ts";

it("pins a named service when a resume call omits its provider", () => {
  expect(namedRecovery("继续查上次那个 OpenList 文件")).toBe("openlist");
  expect(namedRecovery("恢复巡影的转存任务")).toBe("mediary");
  expect(namedRecovery("继续上次 OpenStrm 同步")).toBe("openstrm");
  expect(namedRecovery("重启后继续之前补集的回执核对")).toBe("episodes");
  expect(namedRecovery("分别检查巡影和 OpenList")).toBeUndefined();
});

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
