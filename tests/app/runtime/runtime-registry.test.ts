import { describe, expect, it } from "vitest";
import {
  selectRuntimeBootstrap,
  selectRuntimeName,
} from "../../../src/app/runtime/runtime-registry.ts";

describe("Agent runtime selection", () => {
  it("defaults to Pi and explains how to remove stale settings", () => {
    expect(selectRuntimeName({})).toBe("pi");
    expect(selectRuntimeName({ THEBE_RUNTIME: " " }, " ")).toBe("pi");
    expect(() => selectRuntimeName({}, "dsh")).toThrow(/config.json.*Remove/);
    expect(() => selectRuntimeName({ THEBE_RUNTIME: "dsh" })).toThrow(
      /THEBE_RUNTIME.*Remove/
    );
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
  });

  it("fails closed on an unknown persisted runtime", () => {
    expect(() => selectRuntimeName({}, "codex")).toThrow(/config\.json/);
  });

  it("validates the saved runtime only when the environment does not override it", () => {
    expect(selectRuntimeName({ THEBE_RUNTIME: "pi" }, 42)).toBe("pi");
    expect(() => selectRuntimeName({}, 42)).toThrow(
      /Invalid runtime in config.json/
    );
  });

  it("keeps Pi provider defaults and their credential mapping", () => {
    expect(
      selectRuntimeBootstrap(undefined, {
        OPENAI_API_KEY: "openai-key",
      })
    ).toEqual({
      model: { providerId: "openai", modelId: "gpt-4o" },
      primaryApiKey: { providerId: "openai", key: "openai-key" },
    });
  });
});
