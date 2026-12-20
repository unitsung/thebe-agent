import { expect, it } from "vitest";
import {
  modelKey,
  providerPayload,
} from "../admin/pages/models/model-settings.ts";

const previous = {
  providerId: "gateway",
  baseUrl: "https://example.org/v1",
  api: "openai-responses" as const,
  models: [
    {
      id: "group/a",
      name: "A",
      contextWindow: 100000,
      maxTokens: 8192,
      reasoning: true,
      thinkingLevelMap: { low: "low", max: null },
    },
    { id: "old" },
  ],
};
const draft = {
  baseUrl: previous.baseUrl,
  api: previous.api,
  apiKey: " ",
  modelIds: " group/a\n\n b ",
};

it("retains model capabilities and omits an unchanged key when editing the catalog", () => {
  const payload = providerPayload(draft, previous);
  expect(payload.models).toEqual([previous.models[0], { id: "b" }]);
  expect(payload).not.toHaveProperty("apiKey");
  expect(modelKey({ providerId: "gateway", modelId: "group/a" })).not.toBe(
    modelKey({ providerId: "gateway/group", modelId: "a" })
  );
});
it("rejects duplicate IDs and prevents redirecting stored credentials to another host", () => {
  expect(() =>
    providerPayload({ ...draft, modelIds: "a\n a " }, previous)
  ).toThrow(/unique/);
  const changed = { ...draft, baseUrl: "https://other.example/v1" };
  expect(() => providerPayload(changed, previous)).toThrow(/new API key/);
  expect(
    providerPayload({ ...changed, apiKey: " replacement " }, previous).apiKey
  ).toBe("replacement");
});
