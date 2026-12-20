import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import { createThebeApp } from "../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";

const provider: ContainerInfoProvider = {
  listContainers: async () => [],
  inspectContainer: async (id) => ({
    id,
    name: "x",
    image: "x",
    state: "exited",
    config: {},
  }),
  getContainerLogs: async () => "",
  getStatusSummary: async () => ({
    totalContainers: 0,
    runningContainers: 0,
    pausedContainers: 0,
    exitedContainers: 0,
    lastUpdated: 1,
  }),
  restartContainer: async () => {},
};

describe("sessions owned by another runtime", () => {
  it("refuses to read or resume a session from a different runtime", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-foreign-session-"));
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider,
      agentStoreDir: dir,
    });
    await writeFile(
      join(dir, "foreign-session.json"),
      JSON.stringify({
        thebeSessionId: "foreign-session",
        runtimeId: "unknown-runtime",
        runtimeSessionId: "unknown-session",
      })
    );

    await expect(
      app.agent.prompt("continue", { thebeSessionId: "foreign-session" })
    ).rejects.toMatchObject({ status: 409, code: "session_runtime_mismatch" });
    await expect(
      app.agent.loadMessages("foreign-session")
    ).rejects.toMatchObject({ status: 409, code: "session_runtime_mismatch" });
  });
});
