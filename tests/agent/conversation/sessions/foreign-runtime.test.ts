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
  it("reads history through the foreign reader and refuses to continue here", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-foreign-session-"));
    const fake = createFakeRuntime({ runtimeId: "fake-runtime" });
    let activeResumes = 0;
    const runtime = {
      ...fake.runtime,
      async resumeSession(
        ...args: Parameters<typeof fake.runtime.resumeSession>
      ) {
        activeResumes += 1;
        return fake.runtime.resumeSession(...args);
      },
    };
    const foreign = [{ id: "pi-1", role: "user" as const, text: "from Pi" }];
    const app = createThebeApp({
      runtime,
      provider,
      agentStoreDir: dir,
      foreignSessionMessages: async (meta) =>
        meta.runtimeId === "pi-coding-agent" ? foreign : undefined,
    });
    await writeFile(
      join(dir, "foreign-session.json"),
      JSON.stringify({
        thebeSessionId: "foreign-session",
        runtimeId: "pi-coding-agent",
        runtimeSessionId: "pi-session-1",
        title: "old chat",
      })
    );

    await expect(app.agent.loadMessages("foreign-session")).resolves.toEqual(
      foreign
    );
    expect(activeResumes).toBe(0);

    await expect(
      app.agent.prompt("continue", { thebeSessionId: "foreign-session" })
    ).rejects.toMatchObject({
      status: 409,
      code: "session_runtime_mismatch",
    });
  });

  it("refuses a foreign session when no reader is configured", async () => {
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
        runtimeId: "deepseek-harness",
        runtimeSessionId: "dsh-session-1",
      })
    );

    await expect(app.agent.loadMessages("foreign-session")).rejects.toMatchObject(
      { status: 409, code: "session_runtime_mismatch" }
    );
  });
});
