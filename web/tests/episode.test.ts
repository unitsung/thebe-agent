import { expect, it } from "vitest";
import { episodeLabel } from "../admin/pages/chat/episode.ts";

const card = {
  provider: "openlist",
  kind: "episode",
  item_id: "f15b4ec39fd53cc6303b.64cb8fce5b3904c49920.a698af55cff27a23761b",
  episode: { series: "万神殿", season: 1, number: 7 },
};
it("displays only the series, episode and provider from a Core handoff", () => {
  expect(episodeLabel(JSON.stringify(card))).toEqual({
    source: "OpenList",
    title: "万神殿",
    label: "S01E07",
  });
  expect(
    episodeLabel(
      JSON.stringify({
        provider: "emby",
        kind: "episode",
        item_id: "324119",
        episode: { series: "万神殿", season: 1, number: 1 },
      })
    )
  ).toEqual({ source: "Emby", title: "万神殿", label: "S01E01" });
});
it("does not interpret incomplete or mismatched references as episodes", () => {
  expect(episodeLabel(JSON.stringify(card).slice(0, -1))).toBeUndefined();
  expect(
    episodeLabel(JSON.stringify({ ...card, provider: "emby" }))
  ).toBeUndefined();
  expect(
    episodeLabel(
      JSON.stringify({ ...card, episode: { ...card.episode, number: 0 } })
    )
  ).toBeUndefined();
});
