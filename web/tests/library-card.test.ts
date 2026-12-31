import { expect, it } from "vitest";
import { libraryLabel } from "../admin/pages/chat/library-card.ts";

it("limits a music handoff to its recording metadata, ignoring remote links", () => {
  const song = { title: "大地", artist: "BEYOND", album: "秘密警察" };
  const ref = {
    kind: "song",
    provider: "navidrome",
    item_id: crypto.randomUUID(),
    song,
  };
  expect(libraryLabel(JSON.stringify(ref))).toEqual({
    title: song.title,
    label: "BEYOND · 秘密警察",
    source: "Navidrome",
  });
  expect(
    libraryLabel(JSON.stringify({ ...ref, item_id: "https://" }))
  ).toBeUndefined();
  expect(
    libraryLabel(JSON.stringify({ ...ref, song: undefined }))
  ).toBeUndefined();
});

const card = {
  provider: "openlist",
  kind: "episode",
  item_id: "f15b4ec39fd53cc6303b.64cb8fce5b3904c49920.a698af55cff27a23761b",
  episode: { series: "万神殿", season: 1, number: 7 },
};
it("displays only the series, episode and provider from a Core handoff", () => {
  expect(libraryLabel(JSON.stringify(card))).toEqual({
    source: "OpenList",
    title: "万神殿",
    label: "S01E07",
  });
  expect(
    libraryLabel(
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
  expect(libraryLabel(JSON.stringify(card).slice(0, -1))).toBeUndefined();
  expect(
    libraryLabel(JSON.stringify({ ...card, provider: "emby" }))
  ).toBeUndefined();
  expect(
    libraryLabel(
      JSON.stringify({ ...card, episode: { ...card.episode, number: 0 } })
    )
  ).toBeUndefined();
});
