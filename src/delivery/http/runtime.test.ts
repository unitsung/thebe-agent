import { describe, expect, it } from "vitest";
import type { RuntimeSettings } from "../../app/runtime-settings.ts";
import { createThebeHttpRouter } from "./router.ts";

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

    const write = await router.handle(
      new Request("http://localhost/v1/runtime", {
        method: "PATCH",
        body: JSON.stringify({ runtime: "pi" }),
      })
    );
    expect(write.status).toBe(409);
    expect(await write.json()).toMatchObject({
      code: "restart_required",
      configured: "pi",
      active: "dsh",
    });

    const invalid = await router.handle(
      new Request("http://localhost/v1/runtime", {
        method: "PATCH",
        body: JSON.stringify({ runtime: "codex" }),
      })
    );
    expect(invalid.status).toBe(400);
  });
});
