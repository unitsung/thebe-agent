import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import { createThebeAgent } from "../../../../src/agent/create.ts";

function emptyProvider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("inspect not used");
    },
    getContainerLogs: async () => {
      throw new Error("logs not used");
    },
    getStatusSummary: async () => {
      throw new Error("summary not used");
    },
  };
}

let dir: string | undefined;
const prevCwd = process.cwd();
const prevHome = process.env.HOME;

afterEach(async () => {
  process.chdir(prevCwd);
  if (prevHome === undefined) delete process.env.HOME;
  else process.env.HOME = prevHome;
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

async function setup() {
  dir = await mkdtemp(join(tmpdir(), "thebe-expert-"));
  process.chdir(dir);
  process.env.HOME = dir;
  const fake = createFakeRuntime();
  const agent = createThebeAgent({
    runtime: fake.runtime,
    provider: emptyProvider(),
    workspacePath: dir,
  });
  const parent = await agent.createSession({ title: "parent" });
  return { fake, agent, parentSessionId: parent.thebeSessionId };
}

describe("read-only expert bridge", () => {
  it("runs a read-only profile synchronously and returns its bounded text", async () => {
    const { fake, agent, parentSessionId } = await setup();
    fake.queueTurns([{ kind: "text", text: "Everything is healthy." }]);

    const result = await agent.askExpert({
      profileName: "ticket-observer",
      question: "Is anything unhealthy?",
      parentSessionId,
    });

    expect(result.status).toBe("completed");
    expect(result.profileName).toBe("ticket-observer");
    expect(result.text).toContain("Everything is healthy.");
    expect(agent.getSubagent(result.runId)?.status).toBe("completed");
    // The run is a normal subagent run, so it appears in the parent's list.
    const runs = await agent.listSubagents(parentSessionId);
    expect(runs.some((run) => run.runId === result.runId)).toBe(true);
  });

  it("refuses a profile that may write", async () => {
    const { agent, parentSessionId } = await setup();

    await expect(
      agent.askExpert({
        profileName: "goal-worker",
        question: "Change the config.",
        parentSessionId,
      })
    ).rejects.toMatchObject({ code: "expert_read_only_required" });
  });

  it("refuses an unknown profile", async () => {
    const { agent, parentSessionId } = await setup();

    await expect(
      agent.askExpert({
        profileName: "no-such-expert",
        question: "Anything?",
        parentSessionId,
      })
    ).rejects.toMatchObject({ status: 404 });
  });

  it("offers subagent_ask to the main Session and no write-capable expert tool", async () => {
    dir = await mkdtemp(join(tmpdir(), "thebe-expert-main-"));
    process.chdir(dir);
    process.env.HOME = dir;
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "text", text: "main reply" }]);
    const toolNames: string[][] = [];
    const agent = createThebeAgent({
      runtime: {
        ...fake.runtime,
        async createSession(options) {
          toolNames.push((options.customTools ?? []).map((tool) => tool.name));
          return fake.runtime.createSession(options);
        },
      },
      provider: emptyProvider(),
      workspacePath: dir,
    });

    await agent.askMainSession("anything?");

    const mainTools = toolNames.find((names) => names.includes("subagent_ask"));
    expect(mainTools).toContain("subagent_ask");
    expect(mainTools).not.toContain("spawnSubagent");
    expect(mainTools).not.toContain("cancelSubagent");
  });
});
