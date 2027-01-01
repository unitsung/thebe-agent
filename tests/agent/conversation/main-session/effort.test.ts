import { expect, it } from "vitest";
import { conversationalEffort } from "../../../../src/agent/conversation/main-session/service.ts";
import type { RuntimeThinkingInfo } from "../../../../src/agent/runtime/interface.ts";

const model: RuntimeThinkingInfo = {
  supportsThinking: true,
  level: "medium",
  availableLevels: ["off", "low", "medium", "high"],
};

it("reserves deeper reasoning for analysis and leaves unsupported models alone", () => {
  expect(conversationalEffort("随便", model)).toBe("off");
  expect(conversationalEffort("播放康斯坦丁", model)).toBe("low");
  expect(conversationalEffort("播放失败了，帮我分析原因", model)).toBe("high");
  expect(conversationalEffort("播放失败怎么处理", model)).toBe("medium");
  expect(
    conversationalEffort("分析原因", {
      ...model,
      availableLevels: ["low", "medium"],
    })
  ).toBe("medium");
  expect(
    conversationalEffort("分析原因", { ...model, supportsThinking: false })
  ).toBeUndefined();
});
