import { describe, expect, it, vi } from "vitest";
import {
  RuntimeSwitchError,
  type RuntimeSettings,
  type RuntimeSettingsView,
} from "../../../../../src/app/runtime/runtime-settings.ts";
import { createThebeHttpRouter } from "../../../../../src/delivery/http/router.ts";

function settings(): RuntimeSettings {
  let configured: "dsh" | "pi" | null = null;
  return {
    get: () => ({
      active: "dsh",
      configured,
      source: configured ? "config" : "default",
    }),
    set: (value) => {
      configured = value;
      return {
        active: "dsh",
        configured,
        source: configured ? "config" : "default",
      };
    },
  };
}

function patch(runtime: string | null): Request {
  return new Request("http://localhost/v1/runtime", {
    method: "PATCH",
    body: JSON.stringify({ runtime }),
  });
}

describe("runtime route", () => {
  it("reads and persists the next-start runtime", async () => {
    const router = createThebeHttpRouter({
      version: "test",
      runtimeSettings: settings(),
    });

    const read = await router.handle(
      new Request("http://localhost/v1/runtime")
    );
    expect(await read.json()).toEqual({
      active: "dsh",
      configured: null,
      source: "default",
    });

    const write = await router.handle(patch("pi"));
    expect(write.status).toBe(409);
    expect(await write.json()).toMatchObject({
      code: "restart_required",
      configured: "pi",
      active: "dsh",
    });

    const invalid = await router.handle(patch("codex"));
    expect(invalid.status).toBe(400);
  });

  it("switches in place when the host can rebuild the runtime", async () => {
    let active: "dsh" | "pi" = "dsh";
    let configured: "dsh" | "pi" | null = null;
    const view = (): RuntimeSettingsView => ({
      active,
      configured,
      source: configured ? "config" : "default",
    });
    const apply = vi.fn(async (value: "dsh" | "pi" | null) => {
      configured = value;
      active = value ?? "dsh";
      return view();
    });
    const router = createThebeHttpRouter({
      version: "test",
      runtimeSettings: { get: view, set: () => view(), apply },
    });

    const write = await router.handle(patch("pi"));
    expect(write.status).toBe(200);
    expect(await write.json()).toEqual({
      ok: true,
      active: "pi",
      configured: "pi",
      source: "config",
    });
    expect(apply).toHaveBeenCalledWith("pi");
  });

  it("keeps the current runtime when a switch fails", async () => {
    const apply = vi.fn(async () => {
      throw new RuntimeSwitchError("Pi runtime could not start.");
    });
    const router = createThebeHttpRouter({
      version: "test",
      runtimeSettings: {
        get: () => ({ active: "dsh", configured: null, source: "default" }),
        set: () => ({
          active: "dsh",
          configured: null,
          source: "default",
        }),
        apply,
      },
    });

    const write = await router.handle(patch("pi"));
    expect(write.status).toBe(409);
    expect(await write.json()).toEqual({
      ok: false,
      code: "runtime_switch_failed",
      error: "Pi runtime could not start.",
      active: "dsh",
      configured: null,
      source: "default",
    });
  });

  it("persists only when THEBE_RUNTIME pins the active runtime", async () => {
    const apply = vi.fn();
    let configured: "dsh" | "pi" | null = null;
    const router = createThebeHttpRouter({
      version: "test",
      runtimeSettings: {
        get: () => ({ active: "pi", configured, source: "env" }),
        set: (value) => {
          configured = value;
          return { active: "pi", configured, source: "env" };
        },
        apply,
      },
    });

    const write = await router.handle(patch("dsh"));
    expect(write.status).toBe(409);
    expect(await write.json()).toMatchObject({
      code: "restart_required",
      configured: "dsh",
      source: "env",
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("rejects PATCH /v1/runtime with 503 while quiesced", async () => {
    const router = createThebeHttpRouter({
      version: "test",
      agent: {
        isQuiesced: () => true,
      } as unknown as Parameters<typeof createThebeHttpRouter>[0]["agent"],
      runtimeSettings: settings(),
    });
    const blocked = await router.handle(patch("pi"));
    expect(blocked.status).toBe(503);
  });
});
