import { expect, it } from "vitest";
import {
  attachReceipt,
  receiptAfterRead,
} from "../../../../src/adapters/pi/session/episode-receipt.ts";

// Minimal projection of a live paired publication, with identifiers removed.
const episode = { series: "[title]", season: 1, number: 7 };
const card = { provider: "emby", kind: "episode", item_id: "[item]", episode };
const sourceId = "[source]";
const pinned = { ...card, source_id: sourceId };
const repair = {
  status: "indexed",
  sourceId,
  cues: 711,
  pairedSubtitle: { status: "indexed", index: 4 },
};
const result = {
  status: "episode_found",
  results: { libraryCard: pinned, repair },
};
const request = { intent: "receipt" };
const receipt = receiptAfterRead(undefined, request, result)!;
const fence = (value: unknown) =>
  "```thebe:library\n" + JSON.stringify(value) + "\n```";

it("attaches a timed sidecar summary only to the verified library version", () => {
  const input = { intent: "library", requireExternalSubtitles: true };
  const evidence = {
    status: "episode_found",
    results: {
      libraryCard: pinned,
      selectedSubtitles: {
        sourceId,
        verifiedExternal: { indexes: [4], cues: 711, durationCheck: "within" },
      },
    },
  };
  const proof = receiptAfterRead(undefined, input, evidence)!;
  const body = fence(pinned);
  const answer = attachReceipt(body, proof, true);
  expect(answer).toBe("外挂轨道 4 · 字幕 711 条 · 时间在片长内\n\n" + body);
  expect(attachReceipt(answer, proof, true)).toBe(answer);
  expect(attachReceipt(fence(card), proof, true)).toBe(fence(card));
  expect(
    receiptAfterRead(proof, { intent: "library" }, evidence)
  ).toBeUndefined();
  evidence.results.selectedSubtitles.sourceId = "other";
  expect(receiptAfterRead(proof, input, evidence)).toBeUndefined();
  evidence.results.selectedSubtitles.sourceId = sourceId;
  evidence.results.selectedSubtitles.verifiedExternal.durationCheck = "unknown";
  expect(receiptAfterRead(proof, input, evidence)).toBeUndefined();
});

it("adds the count and verified index once without changing the card or suggestions", () => {
  const body = fence(pinned) + '\n\n```thebe:suggest\n["字幕详情"]\n```';
  const answer = attachReceipt(body, receipt, true);
  expect(answer).toBe(
    "Emby 已入库 · SRT 字幕 711 条 · 已核对外挂轨道 4\n\n" + body
  );
  expect(attachReceipt(answer, receipt, true)).toBe(answer);
  const hidden = fence({
    ...pinned,
    episode: { ...episode, series: "[alias]" },
  });
  const local = attachReceipt(hidden, receipt, false, () => "[alias]");
  expect(local).toContain("711 SRT cues");
  expect(local).not.toContain(episode.series);
});

it("does not certify an unpinned, stale, different or ambiguous card", () => {
  for (const text of [
    fence(card),
    fence({ ...pinned, source_id: "[other]" }),
    fence({ ...pinned, episode: { ...episode, number: 8 } }),
    fence(pinned) + "\n" + fence(card),
    JSON.stringify(result),
  ])
    expect(attachReceipt(text, receipt, true)).toBe(text);
  expect(
    receiptAfterRead(receipt, request, { status: "no_receipt" })
  ).toBeUndefined();
  expect(
    receiptAfterRead(receipt, request, { status: "incomplete" })
  ).toBeUndefined();
});

it("keeps a receipt across a pinned subtitle read only for a matching export", () => {
  const input = { intent: "subtitles", sourceId };
  const evidence = {
    status: "episode_found",
    results: {
      libraryCard: card,
      selectedSubtitles: { groups: [{ indexes: [4], cues: 711 }] },
    },
  };
  expect(receiptAfterRead(receipt, input, evidence)).toBe(receipt);
  expect(
    receiptAfterRead(receipt, { intent: "subtitles" }, evidence)
  ).toBeUndefined();
  evidence.results.selectedSubtitles.groups.length = 0;
  expect(receiptAfterRead(receipt, input, evidence)).toBeUndefined();
});

it("distinguishes direct access from confirmed video and sidecar indexing", () => {
  const direct = { ...card, provider: "openlist", item_id: "[path digest]" };
  const pending = receiptAfterRead(undefined, request, {
    status: "source_ready",
    results: {
      libraryCard: direct,
      repair: { status: "source_ready", cues: 711 },
    },
  })!;
  expect(attachReceipt(fence(direct), pending, true)).toContain(
    "等待 Emby 入库"
  );
  const unconfirmed = receiptAfterRead(undefined, request, {
    ...result,
    results: {
      libraryCard: pinned,
      repair: { ...repair, pairedSubtitle: { status: "unconfirmed" } },
    },
  })!;
  expect(attachReceipt(fence(pinned), unconfirmed, true)).toContain(
    "外挂轨道待确认"
  );
});
