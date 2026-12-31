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
  emby_item: ({
    id,
    season,
    episode,
    verifyStream,
    verifySubtitles,
    sourceId,
  }) =>
    emby.inspectSeason(
      id,
      season,
      episode,
      verifyStream,
      verifySubtitles ? { sourceId } : undefined
    ),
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
    : expected === 1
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
if (verified < expected || expected > 1) assert.equal(libraryCard, undefined);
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
    assert.deepEqual(episodeCard.episode, {
      series: query,
      season: Number(season),
      number: Number(episode),
    });
  }
}
if (process.env.THEBE_CHECK_SELECTION === "1") {
  async function select(options, target, failure) {
    const choice = await checkMedia(
      {
        intent: "library",
        provider: "emby",
        query,
        season: Number(season),
        episode: Number(episode),
        ...options,
      },
      new Set(Object.keys(reads)),
      (name, args) => reads[name](args)
    );
    assert.deepEqual(choice.checked, ["emby_search", "emby_item"]);
    assert.equal(choice.results.versionCards, undefined);
    if (!target) {
      assert.equal(choice.status, failure);
      assert.equal(choice.results.libraryCard, undefined);
      assert.equal(choice.results.selectedSubtitles, undefined);
      return;
    }
    assert.equal(choice.status, "episode_found");
    assert.equal(choice.results.verification, "video_header_only");
    assert.equal(choice.results.libraryCard.source_id, target.sourceId);
    assert.equal(choice.results.libraryCard.item_id, target.itemId);
    assert.equal(choice.results.selectedSubtitles.sourceId, target.sourceId);
    assert.equal(
      choice.results.selectedSubtitles.listedTracks,
      target.subtitles.length
    );
  }
  await select({ anyVerified: true }, passed[0], "stream_unconfirmed");
  for (const version of result.versions) {
    const id = version.sourceId;
    await select(
      { sourceId: id },
      passed.find((v) => v.sourceId === id),
      "stream_unconfirmed"
    );
    await select(
      { switchFrom: id },
      passed.find((v) => v.sourceId !== id),
      "no_other_verified_version"
    );
  }
  const widths = new Set(
    result.versions.flatMap((v) => (v.width ? [v.width] : []))
  );
  for (const videoWidth of widths) {
    const matches = result.versions.filter((v) => v.width === videoWidth);
    await select(
      { videoWidth },
      matches.length === 1
        ? passed.find((v) => v.width === videoWidth)
        : undefined,
      matches.length === 1 ? "stream_unconfirmed" : "review_existing"
    );
  }
  console.log("Verified selections", 1 + 2 * expected + widths.size);
}
if (process.env.THEBE_CHECK_SUBTITLES === "1") {
  function parseClock(clock) {
    assert.match(clock, /^\d{2}:[0-5]\d:[0-5]\d\.\d{3}$/);
    const [hours, minutes, seconds, millis] = clock.split(/[:.]/).map(Number);
    return hours * 3600000 + minutes * 60000 + seconds * 1000 + millis;
  }
  let observed;
  const inspect = (sourceId) =>
    checkMedia(
      {
        intent: "subtitles",
        provider: "emby",
        query,
        season: Number(season),
        episode: Number(episode),
        sourceId,
      },
      new Set(Object.keys(reads)),
      async (name, args) => {
        const answer = await reads[name](args);
        if (name === "emby_item") observed = answer.sidecars;
        return answer;
      }
    );
  if (expected > 1) {
    const ambiguous = await inspect();
    assert.equal(ambiguous.status, "review_existing");
    assert(
      !ambiguous.results.libraryCard && !ambiguous.results.selectedSubtitles
    );
  }
  for (const version of passed) {
    const checked = await inspect(expected > 1 ? version.sourceId : undefined);
    assert.equal(checked.status, "episode_found");
    assert.deepEqual(checked.checked, ["emby_search", "emby_item"]);
    const summary = checked.results.selectedSubtitles;
    assert.equal(summary.sourceId, expected > 1 ? version.sourceId : undefined);
    assert.equal(summary.textLanguage, "unverified");
    assert.equal(summary.originalStylesCompared, false);
    assert.equal(summary.unchecked, 0);
    assert.equal(summary.sync, "unverified");
    assert.equal(summary.translation, "unverified");
    assert.equal(checked.results.libraryCard.item_id, version.itemId);
    if (expected > 1)
      assert.equal(checked.results.libraryCard.source_id, version.sourceId);
    const indexes = version.subtitles
      .filter((t) => t.external)
      .map((t) => t.index);
    assert.equal(summary.externalTracks, indexes.length);
    assert.deepEqual(
      summary.groups.flatMap((g) => g.indexes).sort(),
      indexes.sort()
    );
    assert.equal(summary.distinctSrtExports, summary.groups.length);
    assert.equal(observed.sourceId, version.sourceId);
    assert.deepEqual(
      summary.groups.map((g) => [
        parseClock(g.firstTime),
        parseClock(g.lastTime),
      ]),
      observed.groups.map((g) => [g.firstMs, g.lastMs])
    );
    console.log(
      "Inspected external tracks",
      indexes.length,
      "distinct exports",
      summary.groups.length,
      "cues",
      summary.groups.map((g) => [g.cues, g.firstTime, g.lastTime])
    );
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
