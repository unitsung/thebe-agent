import { describe, expect, it, vi } from "vitest";
import { createPolicyEngine } from "../../../src/agent/security/policy-engine.ts";
import {
  availablePipelineTools,
  createPipelineTools,
} from "../../../src/agent/tools/pipeline-tools.ts";
import { PIPELINE_WRITE_TOOL_NAMES } from "../../../src/agent/capabilities/pipeline/interface.ts";

const hash = "a".repeat(40);

describe("Download tool permissions", () => {
  it("only offers provider controls and refuses direct hashes without a session approval", async () => {
    const base = { service: "q", add: vi.fn(), list: vi.fn(), get: vi.fn() };
    expect(availablePipelineTools({ downloads: base })).not.toContain(
      "download_pause"
    );
    const downloads = { ...base, pause: vi.fn(), resume: vi.fn() };
    const tools = createPipelineTools(
      { downloads },
      {
        policy: createPolicyEngine({
          now: () => new Date(),
          allowedToolNames: ["download_pause", "download_resume"],
        }),
        callerId: "c",
      }
    );
    for (const name of ["download_pause", "download_resume"]) {
      expect(PIPELINE_WRITE_TOOL_NAMES).toContain(name);
      const tool = tools.find((item) => item.name === name)!;
      const result = await tool.execute("1", { hashes: [hash] });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).not.toContain(hash);
    }
    expect(downloads.pause).not.toHaveBeenCalled();
    expect(downloads.resume).not.toHaveBeenCalled();
  });

  it("only offers deletion with provider support and keeps the tool policy gate", async () => {
    const base = { service: "q", add: vi.fn(), list: vi.fn(), get: vi.fn() };
    expect(availablePipelineTools({ downloads: base })).not.toContain(
      "download_delete"
    );
    const downloads = { ...base, remove: vi.fn() };
    expect(PIPELINE_WRITE_TOOL_NAMES).toContain("download_delete");
    const deny = createPolicyEngine({
      now: () => new Date(),
      allowedToolNames: [],
    });
    const blocked = createPipelineTools(
      { downloads },
      { policy: deny, callerId: "c" }
    ).find((item) => item.name === "download_delete")!;
    await expect(
      blocked.execute("4", { hashes: [hash], deleteFiles: true })
    ).rejects.toThrow("unknown tool: download_delete");
    expect(downloads.remove).not.toHaveBeenCalled();
  });
});
