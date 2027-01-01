import { expect, it } from "vitest";
import {
  catalog,
  worker,
  listings,
  profileInput,
  sessions,
} from "../admin/pages/experts/contracts.ts";
import { modelKey } from "../admin/pages/models/model-settings.ts";

it("keeps older catalogs visible without assuming configuration support", () => {
  const profiles = [
    { name: "diagnostics", scope: "builtin", description: "Inspect" },
  ];
  expect(catalog({ profiles }).supported).toBe(false);
  expect(() => catalog({ profiles, expertSettings: 1 })).toThrow();
  expect(() => listings({ degraded: true, items: [] })).toThrow();
  expect(
    sessions({ sessions: [{}, { thebeSessionId: "p", title: "Parent" }] })
  ).toEqual([{ label: "Parent · p", value: "p" }]);
});

it("sends only a reviewed model and explicit tools while retaining the original id when editing", () => {
  const model = {
    providerId: "alpha",
    modelId: "test/a",
    displayName: "Preview",
    available: true,
  };
  const values = {
    name: "new",
    systemPrompt: "  Check  ",
    tools: ["read"],
    model: modelKey(model),
    maxTurns: 4,
    maxTokens: 900,
  };
  expect(profileInput(values, [model])).toMatchObject({
    name: "new",
    systemPrompt: "Check",
    allowWrites: false,
    createOnly: true,
    tools: ["read"],
    maxTokens: 900,
  });
  expect(profileInput(values, [model], "original")).toMatchObject({
    name: "original",
    createOnly: false,
    model: { providerId: "alpha", modelId: "test/a" },
  });
  expect(profileInput(values, [])).toBeUndefined();
  for (const tools of [["*"], ["write"], ["run_subagent"], ["bash"]])
    expect(profileInput({ ...values, tools }, [model])).toBeUndefined();
  expect(
    profileInput({ ...values, allowWrites: true, tools: ["write"] }, [model])
  ).toBeDefined();
  expect(profileInput({ ...values, maxTokens: -5 }, [model])).toBeUndefined();
});

it("keeps status and budget evidence without tool arguments or private reasoning", () => {
  const row = {
    runId: "r",
    parentSessionId: "p",
    profileName: "expert",
    turns: 1,
    maxTurns: 5,
    task: "Check",
    status: "running",
    activity: [
      { id: 1, kind: "thinking", title: "secret", at: "now" },
      { id: 2, kind: "tool", title: "read", input: "secret", at: "now" },
      {
        id: 3,
        kind: "status",
        title: "token_budget",
        detail: "34 / 500",
        at: "now",
      },
    ],
  };
  expect(worker(row, "r").activity).toHaveLength(2);
  expect(JSON.stringify(worker(row))).not.toContain("secret");
  expect(worker(row).activity?.at(-1)?.detail).toBe("34 / 500");
  expect(() => worker(row, "different")).toThrow();
  expect(() => worker({ ...row, status: "unknown" })).toThrow();
});
