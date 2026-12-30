import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";
import { createPiCodingAgentRuntime } from "../../../src/adapters/pi/runtime.ts";

it("retires owned model resources only on final shutdown", async () => {
  const agentDir = await mkdtemp(join(tmpdir(), "thebe-runtime-close-"));
  const dispose = vi.spyOn(ModelRuntime.prototype, "dispose");
  try {
    const runtime = await createPiCodingAgentRuntime({ agentDir });
    await runtime.quiesce();
    await runtime.unquiesce();
    expect(dispose).not.toHaveBeenCalled();
    await Promise.all([runtime.dispose(), runtime.dispose()]);
    expect(dispose).toHaveBeenCalledOnce();
    expect(runtime.isQuiesced()).toBe(true);
    await expect(runtime.unquiesce()).rejects.toThrow("disposed");
  } finally {
    dispose.mockRestore();
    await rm(agentDir, { recursive: true, force: true });
  }
});

it("leaves an injected model runtime available to its owner", async () => {
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  try {
    const dispose = vi.spyOn(modelRuntime, "dispose");
    const runtime = await createPiCodingAgentRuntime({ modelRuntime });
    await runtime.dispose();
    expect(dispose).not.toHaveBeenCalled();
  } finally {
    await modelRuntime.dispose();
  }
});
