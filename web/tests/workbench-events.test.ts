import { expect, it, vi } from "vitest";
import { eventRuleText } from "../../src/agent/events/eval/event-rules.ts";
import {
  dryRun,
  readEvents,
  policy,
  saveRules,
  matchedRuleTexts,
} from "../admin/pages/events/rules.ts";
const current = {
  acceptMode: "auto",
  rules: [{ id: "plain", text: "Review" }],
  revision: 9,
  eventConditions: 1,
};
const rule = eventRuleText({
  kind: "download.completed",
  target: "aria2",
  instruction: "Inspect",
})!;

it("previews a sample and the budget gate without calling an API, preserving the historical rule", async () => {
  const api = vi.fn(async (path: string) => {
    if (path === "/v1/policy") return current;
    if (path === "/v1/health")
      return { sources: [{ id: "download-completed", state: "healthy" }] };
    if (path === "/v1/usage/summary")
      return { budget: { dailyTokens: 50, remainingTokens: 0, paused: true } };
    if (path === "/v1/decisions?limit=100")
      return {
        decisions: [
          {
            id: "d",
            at: "2027-01-01T00:00:00Z",
            reason: "Done",
            outcome: "accept",
            matchedRules: [{ id: "old", text: "Earlier" }],
          },
        ],
      };
    throw new Error("Unexpected request");
  });
  const data = await readEvents(api);
  expect(matchedRuleTexts(data.decisions![0]!)).toEqual(["Earlier"]);
  api.mockClear();
  expect(dryRun(data, false, rule, "download.completed", "other")).toBe("miss");
  expect(dryRun(data, true, rule, "download.completed", "aria2")).toBe(
    "paused"
  );
  expect(dryRun(data, false, rule, "download.completed", "aria2")).toBe(
    "budget"
  );
  expect(
    dryRun(
      {
        ...data,
        limits: { dailyTokens: 50, remainingTokens: 10, paused: false },
      },
      false,
      rule,
      "download.completed",
      "aria2"
    )
  ).toBe("auto");
  expect(api).not.toHaveBeenCalled();
});

it("saves only the reviewed rule change, never changes mode, and refuses duplicates and older servers", async () => {
  const api = vi.fn(async () => ({
    ...current,
    rules: [...current.rules, { id: "template", text: rule }],
    revision: 10,
  }));
  const next = await saveRules(api, policy(current), { text: rule });
  expect(api).toHaveBeenCalledExactlyOnceWith("/v1/policy", "PUT", {
    rules: ["Review", rule],
    expectedRevision: 9,
  });
  await expect(saveRules(api, next, { text: rule })).rejects.toThrow();
  await expect(
    saveRules(api, policy({ ...current, eventConditions: undefined }), {
      text: rule,
    })
  ).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
  expect(
    eventRuleText({
      kind: "container.went_down",
      target: "x] broad",
      instruction: "Inspect",
    })
  ).toBeUndefined();
});
