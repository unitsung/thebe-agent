import { describe, expect, it } from "vitest";
import {
  selectDeepSeekHarnessModel,
  selectRuntimeBootstrap,
  selectRuntimeName,
} from "../../../src/app/runtime/runtime-registry.ts";

describe("Agent runtime selection", () => {
  it("defaults to Pi unless DSH is selected explicitly", () => {
    expect(selectRuntimeName({})).toBe("pi");
    expect(selectRuntimeName({ THEBE_RUNTIME: " " }, " ")).toBe("pi");
    expect(selectRuntimeName({}, "dsh")).toBe("dsh");
  });

  it("accepts a normalized explicit Pi selection", () => {
    expect(selectRuntimeName({ THEBE_RUNTIME: " PI " })).toBe("pi");
  });

  it("fails closed on an unknown runtime name", () => {
    expect(() => selectRuntimeName({ THEBE_RUNTIME: "codex" })).toThrow(
      /THEBE_RUNTIME/
    );
  });

  it("uses the persisted runtime when the environment does not decide", () => {
    expect(selectRuntimeName({}, "pi")).toBe("pi");
    expect(selectRuntimeName({ THEBE_RUNTIME: "dsh" }, "pi")).toBe("dsh");
  });

  it("fails closed on an unknown persisted runtime", () => {
    expect(() => selectRuntimeName({}, "codex")).toThrow(/config\.json/);
  });

  it("validates the saved runtime only when the environment does not override it", () => {
    expect(selectRuntimeName({ THEBE_RUNTIME: "dsh" }, 42)).toBe("dsh");
    expect(() => selectRuntimeName({}, 42)).toThrow(
      /Invalid runtime in config.json/
    );
  });

  it("does not let Pi provider credentials redirect an explicit DSH selection", () => {
    expect(
      selectRuntimeBootstrap("dsh", undefined, {
        OPENAI_API_KEY: "openai-key",
        ANTHROPIC_API_KEY: "anthropic-key",
      })
    ).toEqual({});
  });

  it("keeps Pi provider defaults and their credential mapping", () => {
    expect(
      selectRuntimeBootstrap("pi", undefined, {
        OPENAI_API_KEY: "openai-key",
      })
    ).toEqual({
      model: { providerId: "openai", modelId: "gpt-4o" },
      primaryApiKey: { providerId: "openai", key: "openai-key" },
    });
  });

  it("uses the first configured DSH model when no explicit default exists", () => {
    expect(
      selectDeepSeekHarnessModel(undefined, {
        THEBE_DSH_MODELS: "deepseek-v4-pro, deepseek-flash",
      })
    ).toBe("deepseek-v4-pro");
  });

  it("preserves explicit DSH model precedence", () => {
    expect(
      selectDeepSeekHarnessModel("requested", {
        THEBE_DSH_MODEL: "configured",
        THEBE_DSH_MODELS: "listed",
      })
    ).toBe("requested");
    expect(
      selectDeepSeekHarnessModel(undefined, {
        THEBE_DSH_MODEL: "configured",
        THEBE_DSH_MODELS: "listed",
      })
    ).toBe("configured");
  });
});
