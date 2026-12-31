import assert from "node:assert/strict";
import { checkMedia } from "../src/agent/orchestration/media-check.ts";
import { createMediaBrowserProviderFromEnv } from "../src/plugins/media/media-browser/env.ts";

const [query, season, episode, count, readable = count] = process.argv.slice(2);
const expected = Number(count);
const verified = Number(readable);
assert(Number.isInteger(verified) && verified >= 0 && verified <= expected);
assert(
  query && Number.isInteger(expected) && expected >= 1 && expected <= 10,
  "Pass a series title, season, episode and known version count (1–10)"
);
const emby = createMediaBrowserProviderFromEnv("emby");
assert(
  emby,
  "Configure THEBE_EMBY_BASE_URL, THEBE_EMBY_USER_ID and THEBE_EMBY_API_KEY"
);
const reads = {
  emby_search: (args) => emby.searchItems(args),
  emby_item: ({ id, season, episode, verifyStream }) =>
    emby.inspectSeason(id, season, episode, verifyStream),
};
const report = await checkMedia(
  {
    intent: "library",
    provider: "emby",
    query,
    season: Number(season),
    episode: Number(episode),
  },
  new Set(Object.keys(reads)),
  (name, args) => reads[name](args)
);
assert.equal(
  report.status,
  verified === 0
    ? "stream_unconfirmed"
    : verified === expected
      ? "episode_found"
      : "alternate_versions"
);
const { libraryCard, versionCards, episode: result } = report.results;
assert.equal(result.playback, "unverified");
assert.equal(result.versions.length, expected);
const passed = result.versions.filter((v) => v.stream === "header_verified");
assert.equal(passed.length, verified);
if (verified === 1) {
  assert.deepEqual(report.results.selectedSubtitles, {
    sourceId: passed[0].sourceId,
    listedTracks: passed[0].subtitles.length,
    burnedIn: "unverified",
    scope: "this_source_only",
  });
} else assert.equal(report.results.selectedSubtitles, undefined);
if (verified < expected) assert.equal(libraryCard, undefined);
else {
  assert.equal(libraryCard.source_id, undefined);
  assert.equal(libraryCard.item_id, result.versions[0].itemId);
  assert.deepEqual(libraryCard.episode, {
    series: query,
    season: Number(season),
    number: Number(episode),
  });
}
if (expected === 1 || !verified) {
  assert.equal(versionCards, undefined);
} else {
  assert.equal(versionCards?.length, verified);
  assert.equal(new Set(versionCards.map((c) => c.source_id)).size, verified);
  for (const [index, card] of versionCards.entries()) {
    const { source_id, ...episodeCard } = card;
    assert(source_id && source_id === passed[index].sourceId);
    assert.equal(episodeCard.item_id, passed[index].itemId);
    if (libraryCard) assert.deepEqual(episodeCard, libraryCard);
  }
}
console.log(
  "Emby episode verified",
  result.versions.map((v) => ({
    width: v.width,
    height: v.height,
    subtitleTracks: v.subtitles.length,
    stream: v.stream,
  }))
);
