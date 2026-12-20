import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryCredentialStore,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { createThebeAgent } from "../../../../src/agent/index.ts";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import { loadPiSdk } from "../../../../src/adapters/pi/sdk/load-pi.ts";
import { createPiCodingAgentRuntime } from "../../../../src/adapters/pi/runtime.ts";

const CANARY = "sk-canary-s3cret-leak";

function providerWithCanary(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => ({
      id: "abc123",
      name: "nginx",
      image: "nginx:1.27",
      state: "running",
      config: { env: [`API_TOKEN=${CANARY}`] },
    }),
    getContainerLogs: async () => `token=${CANARY}`,
    getStatusSummary: async () => ({
      totalContainers: 1,
      runningContainers: 1,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 1,
    }),
  };
}

async function piProduct(provider: ContainerInfoProvider) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const { ModelRuntime } = await loadPiSdk();
  // A machine's own ~/.pi/agent/models.json must not choose the model under test.
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  await modelRuntime.setRuntimeApiKey(faux.getModel().provider, "test-key");
  const dir = await mkdtemp(join(tmpdir(), "thebe-pi-tools-"));
  const runtime = await createPiCodingAgentRuntime({
    cwd: dir,
    sessionDir: join(dir, "sessions"),
    agentDir: join(dir, "agent"),
    inMemory: false,
    modelRuntime,
    model: {
      providerId: faux.getModel().provider,
      modelId: faux.getModel().id,
    },
  });
  const agent = createThebeAgent({
    runtime,
    provider,
    agentStoreDir: join(dir, "meta"),
  });
  return { faux, agent, runtime };
}

function dump(value: unknown): string {
  return JSON.stringify(value);
}

describe("mixed tools and redaction", () => {
  it("masks credentials in exported tool arguments without changing user text", async () => {
    const { faux, agent } = await piProduct(providerWithCanary());
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("container_inspect", { id: "password=piSecretTail" }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    await agent.send("Inspect this");
    const exported = await agent.exportSession();
    expect(exported.jsonl).toContain("Inspect this");
    expect(dump(exported).includes("piSecretTail")).toBe(false);
  });
  it("keeps the native listing outside the Pi transcript and export", async () => {
    const { faux, agent } = await piProduct({
      ...providerWithCanary(),
      listContainers: async () => [
        {
          id: "app",
          name: "display-only",
          state: "running",
          health: "healthy",
          image: "server",
          created: 0,
          status: "up",
        },
      ],
    });
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "container_list", limit: 1 }),
      ]),
      fauxAssistantMessage([fauxToolCall("container_list", {})]),
      fauxAssistantMessage("done"),
    ]);
    const { thebeSessionId: id } = await agent.prompt("inspect", {
      listingCards: true,
    });
    const call = agent
      .messages()
      .find((message) => message.toolName === "container_list")!;
    expect(call.text).toContain('"normal":1');
    expect(agent.listingRefs(id, call.toolCallId!)).toHaveLength(1);
    expect(dump([agent.messages(), await agent.exportSession()])).not.toMatch(
      /display-only|snapshotId/
    );
  });
  it("one session lists Pi built-ins and container tools", async () => {
    const { agent } = await piProduct(providerWithCanary());
    expect(agent.toolNames()).toEqual(
      expect.arrayContaining([
        "ls",
        "find",
        "grep",
        "read",
        "edit",
        "write",
        "bash",
        "container_list",
        "container_inspect",
        "container_logs",
        "container_status_summary",
      ])
    );
  });

  it("canary is absent from events, Pi-facing messages, and export on success", async () => {
    const { faux, agent } = await piProduct(providerWithCanary());
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("container_inspect", { id: "abc123" }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const result = await agent.send("inspect");
    const exported = await agent.exportSession();
    const blob = [
      dump(result.events),
      dump(agent.messages()),
      exported.jsonl,
      exported.html,
    ].join("\n");
    expect(blob).not.toContain(CANARY);
  });

  it("canary is absent on fail, deny, and cancel paths", async () => {
    const throwing: ContainerInfoProvider = {
      ...providerWithCanary(),
      inspectContainer: async () => {
        throw new Error(`fail ${CANARY}`);
      },
    };
    const { faux, agent } = await piProduct(throwing);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("container_inspect", { id: "abc123" }),
      ]),
      fauxAssistantMessage("failed"),
      fauxAssistantMessage([fauxToolCall("container_start", { id: "abc123" })]),
      fauxAssistantMessage("denied"),
    ]);
    await agent.send("inspect");
    await agent.send("start");
    const exported = await agent.exportSession();
    const blob = [
      dump(agent.messages()),
      dump(agent.lastEvents()),
      exported.jsonl,
    ].join("\n");
    expect(blob).not.toContain(CANARY);

    const cancelling = await piProduct({
      ...providerWithCanary(),
      getContainerLogs: async () => {
        throw new Error(`cancel ${CANARY}`);
      },
    });
    cancelling.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("container_logs", { id: "abc123" })]),
      fauxAssistantMessage("cancelled"),
    ]);
    await cancelling.agent.send("logs");
    const cancelBlob = dump(cancelling.agent.messages());
    expect(cancelBlob).not.toContain(CANARY);
  });
});
