import { expect, it } from "vitest";
import { splitSuggestions } from "../admin/pages/chat/suggestions.ts";

const marker = "```thebe:suggest";
const answer = "现在还不能查询 Navidrome。";
const block = (items: string[]) =>
  [marker, JSON.stringify({ items }), "```"].join("\n");

it("keeps an incomplete or invalid suggestion out of streamed replies", () => {
  for (const tail of [
    marker.slice(0, -3),
    marker + '\n{"items":[',
    marker + "\n{\n```",
  ]) {
    expect(splitSuggestions(answer + "\n" + tail)).toEqual({
      visible: answer,
      items: [],
    });
  }
});

it("keeps the latest suggestions distinct, short and free of slash commands", () => {
  const first = block(["未配置"]);
  const second = block([
    "/media-acquire",
    " 连接已有服务 ",
    "连接已有服务",
    "A".repeat(61),
    "Navidrome",
    "navidrome",
    "引导我安装",
    "再试一次",
  ]);
  expect(splitSuggestions([answer, first, second].join("\r\n"))).toEqual({
    visible: answer,
    items: ["连接已有服务", "Navidrome", "引导我安装"],
  });
});

it("preserves a preceding library card and hides earlier choices as a new block arrives", () => {
  const card = [
    "```thebe:library",
    JSON.stringify({
      provider: "openlist",
      kind: "episode",
      item_id: "f15b4ec39fd53cc6303b.64cb8fce5b3904c49920.a698af55cff27a23761b",
      episode: { series: "万神殿", season: 1, number: 7 },
    }),
    "```",
  ].join("\n");
  expect(
    splitSuggestions([card, block(["查看字幕"]), marker].join("\n"))
  ).toEqual({ visible: card, items: [] });
});
