import { expect, it } from "vitest";
import { conversationalEffort } from "../../../../src/agent/conversation/main-session/service.ts";
import { assistantPlaybooks } from "../../../../src/agent/conversation/system-prompt.ts";
import type { RuntimeThinkingInfo } from "../../../../src/agent/runtime/interface.ts";

const model: RuntimeThinkingInfo = {
  supportsThinking: true,
  level: "medium",
  availableLevels: ["off", "low", "medium", "high"],
};

it("avoids unrelated transfer and repair guides on routine reads", () => {
  expect(assistantPlaybooks("查看下载队列")).toBe("");
  expect(
    assistantPlaybooks("What's the current version of my resources?")
  ).toBe("");
  expect(assistantPlaybooks("检查 App 版本")).toBe("");
  expect(assistantPlaybooks("巡影转存")).toContain("movie_order");
  expect(assistantPlaybooks("修复第三集")).toContain("episodes__apply");
  expect(assistantPlaybooks("如何接入 Cue")).toContain("CUE_URL");
});

it("reserves deeper reasoning for analysis and leaves unsupported models alone", () => {
  expect(conversationalEffort("随便", model)).toBe("off");
  expect(conversationalEffort("播放康斯坦丁", model)).toBe("low");
  expect(conversationalEffort("第二季第三集", model)).toBe("low");
  expect(conversationalEffort("如何打开设置", model)).toBe("medium");
  expect(conversationalEffort("第三集为什么没声音", model)).toBe("high");
  expect(
    conversationalEffort("换一版", {
      ...model,
      level: "high",
      availableLevels: ["off", "high"],
    })
  ).toBe("off");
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
