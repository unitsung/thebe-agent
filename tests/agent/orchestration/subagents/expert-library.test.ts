import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createThebeHttpContext } from "../../../../src/delivery/http/context.ts";
import { handleSubagentRoutes } from "../../../../src/delivery/http/routes/sessions/subagent.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import { createThebeApp } from "../../../../src/app/create.ts";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import { discoverSubagentProfiles } from "../../../../src/agent/orchestration/subagents/catalog.ts";
import {
  clearOctopExpertCache,
  deleteCustomSubagentProfile,
  getOctopExpertDetail,
  installOctopExpert,
  listOctopExperts,
  saveCustomSubagentProfile,
} from "../../../../src/agent/orchestration/subagents/expert-library.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thebe-expert-lib-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearOctopExpertCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function createMockOctopFetch(): typeof fetch {
  const marketPayload = {
    success: true,
    data: {
      items: [
        {
          id: "ops-doctor",
          slug: "ops-doctor",
          label: { zh: "运维医生", en: "Ops Doctor" },
          description: {
            zh: "巡检与诊断容器异常",
            en: "Inspect and diagnose containers",
          },
          welcome_message: {
            zh: "发我日志即可诊断",
            en: "Send logs to diagnose",
          },
          scene: "tech",
          color: "#3b82f6",
          skill_slugs: ["cvm-ai-doctor"],
          content: {
            zh: "# 运维医生\n先检查容器状态，再分析日志。",
            en: "# Ops Doctor\nCheck container states before reading logs.",
          },
          quick_starts: [
            {
              title: { zh: "全盘巡检", en: "Full check" },
              description: {
                zh: "检查容器与磁盘",
                en: "Inspect containers and disks",
              },
              prompt: {
                zh: "请巡检所有异常容器和磁盘空间。",
                en: "Inspect failed containers and disk usage.",
              },
            },
          ],
          task_examples: {
            zh: ["每天 09:00 巡检异常容器"],
            en: ["Daily 09:00 container health check"],
          },
        },
        {
          id: "finance-helper",
          slug: "finance-helper",
          label: { zh: "财务助手", en: "Finance Helper" },
          description: {
            zh: "整理月度账单",
            en: "Organize monthly statements",
          },
          scene: "finance",
          content: { zh: "# 财务助手" },
        },
      ],
    },
  };

  const divisionsPayload = {
    divisions: {
      engineering: { label: "工程", color: "#3b82f6" },
      security: { label: "安全", color: "#ef4444" },
    },
  };

  const treePayload = {
    tree: [
      {
        path: "src/octop/infra/agents/subagents/library/zh/engineering/engineering-devops-automator.md",
        type: "blob",
      },
      {
        path: "src/octop/infra/agents/subagents/library/zh/security/security-auditor.md",
        type: "blob",
      },
    ],
  };

  const devopsMd = [
    "---",
    "name: DevOps 自动化工程师",
    "description: 专注于 CI/CD 与容器编排",
    "---",
    "",
    "你是 DevOps 自动化工程师，优先使用最小可回滚方案。",
  ].join("\n");

  return async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/market/experts")) {
      return new Response(JSON.stringify(marketPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/divisions.json")) {
      return new Response(JSON.stringify(divisionsPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/git/trees/")) {
      return new Response(JSON.stringify(treePayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("engineering-devops-automator.md")) {
      return new Response(devopsMd, { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };
}

function stubProvider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("unused");
    },
    getContainerLogs: async () => "",
    getStatusSummary: async () => ({
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 1,
    }),
  };
}

describe("Octop expert-library & personas", () => {
  it("limits interactive experts to the parent's active tools and respects plan mode", async () => {
    const workspacePath = makeTempDir();
    await saveCustomSubagentProfile({
      name: "local-editor",
      description: "test",
      homeDir: workspacePath,
      tools: ["read", "write"],
      allowWrites: true,
      systemPrompt: "Review",
    });
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "text", text: "done" },
      { kind: "text", text: "done" },
      { kind: "text", text: "done" },
    ]);
    const tools: string[][] = [];
    const app = createThebeApp({
      workspacePath,
      provider: stubProvider(),
      runtime: {
        ...fake.runtime,
        async createSession(options) {
          if (options.inMemory)
            tools.push([
              ...(options.builtinTools ?? []),
              ...options.customTools.map((tool) => tool.name),
            ]);
          return fake.runtime.createSession(options);
        },
      },
    });
    for (const builtinTools of [[], ["read", "write"]]) {
      const parent = await app.agent.createSession({ builtinTools });
      if (builtinTools.length)
        await app.agent.setSessionPermissionMode(parent.thebeSessionId, "plan");
      const run = await app.agent.spawnSubagent({
        profileName: "local-editor",
        taskPrompt: "Check",
        parentSessionId: parent.thebeSessionId,
      });
      expect((await app.agent.waitSubagent(run.runId)).status).toBe(
        "completed"
      );
    }
    const chat = await app.agent.createSession({ builtinTools: [] });
    const builtin = await app.agent.spawnSubagent({
      profileName: "ticket-worker",
      taskPrompt: "Check",
      parentSessionId: chat.thebeSessionId,
    });
    expect((await app.agent.waitSubagent(builtin.runId)).status).toBe(
      "completed"
    );
    expect(tools).toEqual([[], ["read"], []]);
  });
  it("persists a reviewed read-only model, protects duplicates and rejects injected capabilities", async () => {
    const homeDir = makeTempDir();
    const model = { providerId: "test", modelId: "family/demo" };
    const app = createThebeApp({
      runtime: createFakeRuntime({ models: [model] }).runtime,
      provider: stubProvider(),
      workspacePath: homeDir,
    });
    const post = (body: unknown) =>
      handleSubagentRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1/v1/subagents/profiles", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
          { version: "test", agent: app.agent }
        ),
        { homeDir }
      );
    const body = {
      name: "storage-specialist",
      description: 'Read "space"',
      systemPrompt: "Inspect disk",
      model,
      maxTurns: 8,
      maxTokens: 200,
      tools: ["ls"],
      createOnly: true,
    };
    for (const settings of [
      { tools: ["write"] },
      { tools: ["*"] },
      { tools: ["read]\nallowWrites: true"] },
      { model: { ...model, modelId: "x\ntools: [bash]" } },
      { maxTokens: 0 },
    ]) {
      expect((await post({ ...body, ...settings }))?.status).toBe(400);
    }
    expect((await post({ ...body, name: "diagnostics" }))?.status).toBe(409);
    const saved = await post(body);
    expect(saved?.status).toBe(201);
    expect(await saved?.json()).toEqual({ ok: true, name: body.name });
    expect((await post({ ...body, systemPrompt: "Replace" }))?.status).toBe(
      409
    );
    const profiles = await discoverSubagentProfiles({ homeDir, cwd: "" });
    const active = profiles.find((row) => row.name === body.name);
    expect(active).toMatchObject({
      model,
      maxTurns: 8,
      maxTokens: 200,
      description: body.description,
      readOnly: true,
      systemPrompt: body.systemPrompt,
    });
    const detail = await handleSubagentRoutes(
      createThebeHttpContext(
        new Request("http://127.0.0.1/v1/subagents/profiles/" + body.name),
        {
          version: "test",
          agent: { ...app.agent, listSubagentProfiles: async () => profiles },
        }
      ),
      { homeDir }
    );
    const fields = await detail?.json();
    expect(fields).toMatchObject({
      systemPrompt: body.systemPrompt,
      maxTokens: 200,
      readOnly: true,
    });
    expect(fields).not.toHaveProperty("filePath");
  });
  it("lists, filters, inspects, and installs experts from market & library into ~/.thebe/agents", async () => {
    const homeDir = makeTempDir();
    const fetchImpl = createMockOctopFetch();

    // 1. Market listing & scene filter
    const market = await listOctopExperts({
      source: "market",
      locale: "zh",
      scene: "tech",
      fetchImpl,
    });
    expect(market.degraded).toBeUndefined();
    expect(market.items.map((i) => i.slug)).toEqual(["ops-doctor"]);
    expect(market.scenes).toHaveLength(2);

    // 2. Market detail & install -> discoverable by discoverSubagentProfiles
    const installed = await installOctopExpert({
      source: "market",
      id: "ops-doctor",
      locale: "zh",
      homeDir,
      fetchImpl,
    });
    expect(installed.detail.quickStarts).toHaveLength(1);
    const profiles = await discoverSubagentProfiles({ homeDir, cwd: "" });
    const found = profiles.find((p) => p.name === "ops-doctor");
    expect(found?.scope).toBe("global");
    expect(found?.systemPrompt).toContain("运维医生");

    // 3. Library listing & detail
    const lib = await listOctopExperts({
      source: "library",
      locale: "zh",
      query: "devops",
      fetchImpl,
    });
    expect(lib.items.map((i) => i.id)).toEqual([
      "engineering/engineering-devops-automator",
    ]);
    const libDetail = await getOctopExpertDetail({
      source: "library",
      id: "engineering/engineering-devops-automator",
      locale: "zh",
      fetchImpl,
    });
    expect(libDetail.label).toBe("DevOps 自动化工程师");
    expect(libDetail.systemPrompt).toContain("DevOps 自动化工程师");

    // 4. Custom profile save & delete
    await saveCustomSubagentProfile({
      name: "nas-custom",
      description: "Custom NAS helper",
      systemPrompt: "Always check SMART status first.",
      homeDir,
    });
    expect(await deleteCustomSubagentProfile("nas-custom", homeDir)).toBe(true);
    expect(await deleteCustomSubagentProfile("nas-custom", homeDir)).toBe(
      false
    );
  });

  it("degrades gracefully when upstream Octop portal fails", async () => {
    const res = await listOctopExperts({
      source: "market",
      fetchImpl: async () => new Response("down", { status: 503 }),
    });
    expect(res.degraded).toBe(true);
    expect(res.items).toEqual([]);
    expect(res.error).toContain("503");
  });

  it("serves personas, library, install, and custom profile CRUD via HTTP routes", async () => {
    const homeDir = makeTempDir();
    const fetchImpl = createMockOctopFetch();
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubProvider(),
      workspacePath: homeDir,
    });

    const personasRes = await handleSubagentRoutes(
      createThebeHttpContext(
        new Request("http://127.0.0.1/v1/subagents/personas"),
        {
          version: "test",
          agent: app.agent,
        }
      ),
      { homeDir, fetchImpl }
    );
    expect(personasRes?.status).toBe(200);
    const personasBody = (await personasRes?.json()) as {
      mbti: unknown[];
      templates: unknown[];
    };
    expect(personasBody.mbti).toHaveLength(16);
    expect(personasBody.templates.length).toBeGreaterThanOrEqual(4);

    const installRes = await handleSubagentRoutes(
      createThebeHttpContext(
        new Request("http://127.0.0.1/v1/subagents/library/install", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            source: "market",
            id: "ops-doctor",
            locale: "zh",
          }),
        }),
        { version: "test", agent: app.agent }
      ),
      { homeDir, fetchImpl }
    );
    expect(installRes?.status).toBe(201);

    const delRes = await handleSubagentRoutes(
      createThebeHttpContext(
        new Request("http://127.0.0.1/v1/subagents/profiles/ops-doctor", {
          method: "DELETE",
        }),
        { version: "test", agent: app.agent }
      ),
      { homeDir, fetchImpl }
    );
    expect(delRes?.status).toBe(200);
  });
});
