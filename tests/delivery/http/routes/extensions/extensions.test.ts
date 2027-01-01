import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import { createThebeAgent } from "../../../../../src/agent/index.ts";
import type { McpRegistry } from "../../../../../src/agent/extensions/mcp.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createThebeHttpHandler } from "../../../../../src/delivery/http/handler.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import type { OpenApiDocument } from "../../../../../src/delivery/http/openapi.ts";
import { createJsonAgentSettingsStore } from "../../../../../src/agent/settings/store.ts";

function provider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("unused");
    },
    getContainerLogs: async () => "ok",
    getStatusSummary: async () => ({
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 1,
    }),
  };
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

describe("skills / MCP / resources / permission-mode product HTTP", () => {
  it("imports disabled skills, preserves them across recreation, and refuses traversal or replacement", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-skill-import-"));
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    const content =
      "---\nname: nas-check\ndescription: Read-only NAS inspection\n---\nInspect status without making changes.\n";
    const post = (text: string) =>
      app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/skills", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ content: text }),
        })
      );
    expect(await json(await post(content))).toMatchObject({
      name: "nas-check",
      enabled: false,
      scope: "project",
    });
    expect(
      (await post(content.replace("Read-only NAS inspection", "Changed")))
        .status
    ).toBe(400);
    expect((await post(content.replace("nas-check", "../escape"))).status).toBe(
      400
    );
    expect((await post("x".repeat(1_048_577))).status).toBe(400);
    expect(
      await readFile(join(dir, ".thebe", "skills", "nas-check.md"), "utf8")
    ).toBe(content);
    const recreated = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    expect(await recreated.agent.getSkill("nas-check")).toMatchObject({
      name: "nas-check",
      enabled: false,
      content,
    });
    await app.agent.quiesce();
    expect((await post(content.replace("nas-check", "another"))).status).toBe(
      503
    );
    app.agent.closeMcp();
    recreated.agent.closeMcp();
  });

  it("edits a project skill in place and refuses a renamed frontmatter or unknown skill", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-skill-edit-"));
    await mkdir(join(dir, ".thebe", "skills"), { recursive: true });
    const filePath = join(dir, ".thebe", "skills", "demo.md");
    await writeFile(
      filePath,
      "---\nname: demo\ndescription: Demo skill\n---\nold body\n"
    );
    const externalDir = await mkdtemp(join(tmpdir(), "thebe-skill-external-"));
    const externalFile = join(externalDir, "linked", "SKILL.md");
    await mkdir(join(externalDir, "linked"));
    await writeFile(
      externalFile,
      "---\nname: linked\ndescription: Linked skill\n---\nbody\n"
    );
    const linkedSkillDir = join(dir, ".thebe", "skills", "linked");
    await mkdir(linkedSkillDir, { recursive: true });
    await symlink(externalFile, join(linkedSkillDir, "SKILL.md"));
    const settingsPath = join(dir, "config.json");
    await writeFile(
      settingsPath,
      JSON.stringify({
        enabledResources: [
          {
            identity: "demo",
            version: "1",
            source: filePath,
            kind: "skill",
          },
          {
            identity: "linked",
            version: "1",
            source: externalFile,
            kind: "skill",
          },
          {
            identity: "builtin",
            version: "1",
            source: "thebe://skills/builtin",
            kind: "skill",
          },
        ],
      })
    );
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
      settingsStore: createJsonAgentSettingsStore(settingsPath),
    });
    const put = (name: string, content: string) =>
      app.handler.handle(
        new Request(
          `http://127.0.0.1:8787/v1/skills/${encodeURIComponent(name)}/content`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ content }),
          }
        )
      );
    const removeSkill = (name: string) =>
      app.handler.handle(
        new Request(
          `http://127.0.0.1:8787/v1/skills/${encodeURIComponent(name)}`,
          {
            method: "DELETE",
          }
        )
      );
    const updated = await json(
      await put(
        "demo",
        "---\nname: demo\ndescription: Demo skill v2\n---\nnew body\n"
      )
    );
    expect(updated).toMatchObject({
      name: "demo",
      description: "Demo skill v2",
      scope: "project",
      editable: true,
    });
    expect(await readFile(filePath, "utf8")).toContain("new body");
    const listed = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/skills", { method: "GET" })
      )
    );
    expect(
      (listed.skills as Array<Record<string, unknown>>).find(
        (skill) => skill.name === "demo"
      )
    ).toMatchObject({ editable: true });
    const listedLinked = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/skills", { method: "GET" })
      )
    );
    expect(
      (listedLinked.skills as Array<Record<string, unknown>>).find(
        (skill) => skill.name === "linked"
      )
    ).toMatchObject({ editable: false });
    expect(
      (
        await put(
          "linked",
          "---\nname: linked\ndescription: Linked skill\n---\nchanged\n"
        )
      ).status
    ).toBe(403);
    expect(await readFile(externalFile, "utf8")).toContain("body");
    expect(await readFile(externalFile, "utf8")).not.toContain("changed");
    expect(
      (
        await put(
          "demo",
          "---\nname: other\ndescription: Demo skill\n---\nnew body\n"
        )
      ).status
    ).toBe(400);
    expect(
      (await put("demo", "---\nname: demo\ndescription: Demo skill\n---\n"))
        .status
    ).toBe(400);
    expect(
      (
        await put(
          "missing",
          "---\nname: missing\ndescription: Demo skill\n---\nbody\n"
        )
      ).status
    ).toBe(404);
    const quiescedApp = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    await quiescedApp.agent.quiesce();
    expect(
      (
        await quiescedApp.handler.handle(
          new Request("http://127.0.0.1:8787/v1/skills/demo/content", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              content:
                "---\nname: demo\ndescription: Demo skill\n---\nblocked body\n",
            }),
          })
        )
      ).status
    ).toBe(503);
    expect(await readFile(filePath, "utf8")).toContain("new body");
    quiescedApp.agent.closeMcp();
    expect((await removeSkill("linked")).status).toBe(403);
    expect((await removeSkill("builtin")).status).toBe(404);
    expect(await readFile(externalFile, "utf8")).toContain("body");
    expect(await json(await removeSkill("demo"))).toEqual({ ok: true });
    await expect(readFile(filePath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      JSON.parse(await readFile(settingsPath, "utf8")).enabledResources
    ).toEqual([
      expect.objectContaining({ identity: "linked", source: externalFile }),
      expect.objectContaining({
        identity: "builtin",
        source: "thebe://skills/builtin",
      }),
    ]);
    expect((await removeSkill("demo")).status).toBe(404);
    await app.agent.quiesce();
    expect((await removeSkill("linked")).status).toBe(503);
    expect(await readFile(externalFile, "utf8")).toContain("body");
    app.agent.closeMcp();
  });

  it("adds durable disabled MCP servers without leaking credentials or replacing existing configuration", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-add-"));
    await mkdir(join(dir, ".thebe"));
    await writeFile(
      join(dir, ".thebe", "mcp.json"),
      JSON.stringify({
        note: "preserved",
        mcpServers: {
          existing: { url: "http://127.0.0.1:1/mcp", disabled: true },
        },
      })
    );
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    const post = (body: unknown) =>
      app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/extensions/mcp/servers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      );
    const response = await post({
      name: "notes",
      url: "http://127.0.0.1:2/mcp",
      headers: { Authorization: "Bearer fixture-secret" },
      readTools: ["notes.read", "notes.list"],
    });
    expect(response.status).toBe(201);
    const result = await json(response);
    expect(result).toMatchObject({
      name: "notes",
      status: "disabled",
      disabled: true,
      availability: { state: "unavailable", reason: "disabled" },
    });
    expect(JSON.stringify(result)).not.toContain("fixture-secret");
    expect(
      JSON.parse(await readFile(join(dir, ".thebe", "mcp.json"), "utf8"))
    ).toMatchObject({
      note: "preserved",
      mcpServers: {
        existing: { disabled: true },
        notes: { disabled: true, readTools: ["notes.read", "notes.list"] },
      },
    });
    expect((await post({ name: "notes", command: "unused" })).status).toBe(400);
    expect((await post({ name: "../escape", command: "unused" })).status).toBe(
      400
    );
    expect(
      (await post({ name: "invalid", url: "file:///tmp/test" })).status
    ).toBe(400);
    expect(
      (await post({ name: "invalid", command: "unused", args: [42] })).status
    ).toBe(400);
    expect(
      (await post({ name: "invalid", command: "unused", readTools: [42] }))
        .status
    ).toBe(400);
    expect(
      (await post({ name: "invalid", command: "unused", readTools: [""] }))
        .status
    ).toBe(400);
    const recreated = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    expect(await recreated.agent.listMcpServers()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "notes",
          disabled: true,
          readTools: ["notes.read", "notes.list"],
        }),
      ])
    );
    app.agent.closeMcp();
    recreated.agent.closeMcp();
  });
  it("removes a Thebe-registered MCP server durably and refuses ones it does not own", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-remove-"));
    await mkdir(join(dir, ".thebe"));
    await writeFile(
      join(dir, ".thebe", "mcp.json"),
      JSON.stringify({
        note: "preserved",
        mcpServers: {
          notes: { url: "http://127.0.0.1:2/mcp", disabled: true },
          keep: { url: "http://127.0.0.1:3/mcp", disabled: true },
        },
      })
    );
    await writeFile(
      join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          external: { url: "http://127.0.0.1:4/mcp", disabled: true },
        },
      })
    );
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    const remove = (name: string) =>
      app.handler.handle(
        new Request(`http://127.0.0.1:8787/v1/extensions/mcp/servers/${name}`, {
          method: "DELETE",
        })
      );

    const inventory = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/extensions/mcp/servers")
      )
    );
    expect(inventory.servers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "notes", removable: true }),
        expect.objectContaining({ name: "external", removable: false }),
      ])
    );
    expect(await json(await remove("notes"))).toEqual({ ok: true });
    expect(
      JSON.parse(await readFile(join(dir, ".thebe", "mcp.json"), "utf8"))
    ).toEqual({
      note: "preserved",
      mcpServers: { keep: { url: "http://127.0.0.1:3/mcp", disabled: true } },
    });
    const names = (await app.agent.listMcpServers()).map(
      (server) => server.name
    );
    expect(names).toContain("keep");
    expect(names).not.toContain("notes");
    expect((await remove("notes")).status).toBe(404);

    const refused = await remove("external");
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({
      code: "mcp_server_not_removable",
    });
    expect(
      JSON.parse(await readFile(join(dir, ".mcp.json"), "utf8")).mcpServers
    ).toHaveProperty("external");

    await app.agent.quiesce();
    expect((await remove("keep")).status).toBe(503);
    app.agent.closeMcp();
  });
  it("exposes the same unverified, preview-only revision for shared skills without leaking content in lists", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-shared-skills-"));
    const folder = join(dir, ".thebe", "skills", "library-lookup");
    await mkdir(folder, { recursive: true });
    const file = join(folder, "SKILL.md");
    const body =
      "---\nname: library-lookup\ndescription: Search\n---\ncustom instructions\n";
    await writeFile(file, body);
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    const get = (suffix: string) =>
      app.handler
        .handle(new Request("http://127.0.0.1:8787/v1/skills" + suffix))
        .then(json);
    try {
      const list = await get("");
      const skill = await get("/library-lookup/content");
      expect(skill).toMatchObject({
        scope: "project",
        version: "sha256:" + skill.contentHash,
        clientSync: { ios: "preview", releaseVerification: "unverified" },
      });
      expect(list.skills).toContainEqual(
        expect.objectContaining({
          name: "library-lookup",
          version: skill.version,
          contentHash: skill.contentHash,
          sourceUrl: skill.sourceUrl,
          clientSync: skill.clientSync,
        })
      );
      expect(JSON.stringify(list)).not.toContain("custom instructions");
      await writeFile(file, body + "edited\n");
      expect((await get("/library-lookup/content")).version).not.toEqual(
        skill.version
      );
    } finally {
      app.agent.closeMcp();
    }
  });

  it("lists, gets, and patches skills without exposing file editing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-skills-http-"));
    await mkdir(join(dir, ".thebe", "skills", "demo-skill"), {
      recursive: true,
    });
    await writeFile(
      join(dir, ".thebe", "skills", "demo-skill", "SKILL.md"),
      "---\nname: demo-skill\ndescription: Demo skill\n---\nsecret skill body\n"
    );
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
    });
    const listed = await json(
      await app.handler.handle(new Request("http://127.0.0.1:8787/v1/skills"))
    );
    const skills = listed.skills as Array<Record<string, unknown>>;
    expect(skills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "demo-skill",
          description: "Demo skill",
          enabled: false,
        }),
      ])
    );
    expect(JSON.stringify(listed)).not.toContain("secret skill body");

    const got = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/skills/demo-skill")
      )
    );
    expect(got.name).toBe("demo-skill");
    expect(got).not.toHaveProperty("content");
    expect(JSON.stringify(got)).not.toContain("secret skill body");
    const content = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/skills/demo-skill/content")
      )
    );
    expect(content).toMatchObject({
      name: "demo-skill",
      content: expect.stringContaining("secret skill body"),
      clientSync: { ios: "unsupported", releaseVerification: "unverified" },
    });
    expect(content.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(content).not.toHaveProperty("filePath");
    expect(
      (
        await app.handler.handle(
          new Request("http://127.0.0.1:8787/v1/skills/unknown/content")
        )
      ).status
    ).toBe(404);

    const patched = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/skills/demo-skill", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      })
    );
    expect(patched.status).toBe(200);
    const after = await json(patched);
    expect(after.enabled).toBe(true);
  });

  it("GET MCP servers and tools without speaking /mcp", async () => {
    const mcp: McpRegistry = {
      async listTools() {
        return [
          {
            id: "mcp:notes/echo",
            name: "mcp:notes/echo",
            description: "echo",
            inputSchema: { type: "object" },
            category: "other",
            permission: "read",
            source: "external",
            serverName: "notes",
          },
        ];
      },
      async listServers() {
        return [
          {
            name: "notes",
            command: "notes-mcp",
            configSource: "env",
            exposure: "codemode",
          },
        ];
      },
      async setServerEnabled(name: string, enabled: boolean) {
        return {
          name,
          status: enabled ? "configured" : "disabled",
          disabled: !enabled,
        };
      },
      async invokeTool() {
        return "ok";
      },
      close() {},
    };
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      mcp,
    });
    const handler = createThebeHttpHandler({ version: "0.1.0", agent });
    const servers = await json(
      await handler.handle(
        new Request("http://127.0.0.1:8787/v1/extensions/mcp/servers")
      )
    );
    expect(servers.servers).toEqual([
      expect.objectContaining({
        name: "notes",
        command: "notes-mcp",
        configSource: "env",
        exposure: "codemode",
        availability: { state: "needs_connection", reason: "not_checked" },
      }),
    ]);
    const tools = await json(
      await handler.handle(
        new Request("http://127.0.0.1:8787/v1/extensions/mcp/tools")
      )
    );
    const listed = tools.tools as Array<Record<string, unknown>>;
    expect(listed).toEqual([
      expect.objectContaining({
        id: "mcp:notes/echo",
        source: "external",
        serverName: "notes",
      }),
    ]);
    expect(listed.some((item) => item.id === "container_list")).toBe(false);
  });

  it("persists tool denials independently of server toggles without connecting or returning secrets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-policy-"));
    await writeFile(
      join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          notes: {
            url: "http://user:private-value@127.0.0.1:1/mcp?key=private-value#private-value",
            headers: { Authorization: "private-value" },
            disabled: true,
          },
        },
      })
    );
    const settingsStore = createJsonAgentSettingsStore(
      join(dir, "config.json")
    );
    const start = () =>
      createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: provider(),
        workspacePath: dir,
        settingsStore,
      });
    let app = start();
    const patch = (body: unknown) =>
      app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/extensions/mcp/servers/notes", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      );
    try {
      for (const invalid of [
        { tool: "" },
        { tool: "echo", toolEnabled: 1 },
        { tool: "echo", toolEnabled: true, readTools: ["echo"] },
        { enabled: true, tool: "echo", toolEnabled: true },
      ])
        expect((await patch(invalid)).status).toBe(400);
      const blocked = await json(
        await patch({ tool: "notes.echo", toolEnabled: false })
      );
      expect(blocked).toMatchObject({
        disabled: true,
        url: "http://127.0.0.1:1/mcp",
        disabledTools: ["notes.echo"],
      });
      expect(JSON.stringify(blocked)).not.toContain("private-value");
      expect(settingsStore.load().mcpServerStates).toEqual([
        { name: "notes", disabledTools: ["notes.echo"] },
      ]);
      await patch({ enabled: true });
      app.agent.closeMcp();
      app = start();
      expect(await app.agent.listMcpServers()).toContainEqual(
        expect.objectContaining({
          name: "notes",
          disabled: false,
          disabledTools: ["notes.echo"],
        })
      );
      await patch({ tool: "notes.echo", toolEnabled: true });
      expect(settingsStore.load().mcpServerStates).toEqual([
        { name: "notes", enabled: true },
      ]);
    } finally {
      app.agent.closeMcp();
    }
  });

  it("PATCHes an MCP server enabled state and persists the product setting", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-mcp-toggle-http-"));
    const settingsStore = createJsonAgentSettingsStore(
      join(dir, "config.json")
    );
    const calls: Array<{ name: string; enabled: boolean }> = [];
    const mcp = {
      async listTools() {
        return [];
      },
      async listServers() {
        return [{ name: "notes", status: "ready", disabled: false }];
      },
      async setServerEnabled(name: string, enabled: boolean) {
        calls.push({ name, enabled });
        return {
          name,
          status: enabled ? "configured" : "disabled",
          disabled: !enabled,
        };
      },
      async invokeTool() {
        return "ok";
      },
      close() {},
    };
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      mcp,
      settingsStore,
    });
    const handler = createThebeHttpHandler({ version: "0.1.0", agent });

    const response = await handler.handle(
      new Request("http://127.0.0.1:8787/v1/extensions/mcp/servers/notes", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      })
    );

    expect(response.status).toBe(200);
    expect(await json(response)).toEqual(
      expect.objectContaining({ name: "notes", disabled: true })
    );
    expect(calls).toEqual([{ name: "notes", enabled: false }]);
    expect(settingsStore.load().mcpServerStates).toEqual([
      { name: "notes", enabled: false },
    ]);
  });

  it("GET/PUT/DELETE enabled resources", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const empty = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/resources/enabled")
      )
    );
    expect(empty.resources).toEqual([]);

    const put = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/resources/enabled/demo-skill", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "skill",
          version: "1.0.0",
          source: "thebe://skills/demo-skill",
        }),
      })
    );
    expect(put.status).toBe(200);
    const stored = await json(put);
    expect(stored).toEqual(
      expect.objectContaining({
        identity: "demo-skill",
        kind: "skill",
        version: "1.0.0",
        source: "thebe://skills/demo-skill",
      })
    );

    const listed = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/resources/enabled")
      )
    );
    expect(listed.resources).toEqual([
      expect.objectContaining({ identity: "demo-skill" }),
    ]);

    const deleted = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/resources/enabled/demo-skill", {
        method: "DELETE",
      })
    );
    expect(deleted.status).toBe(200);
    const after = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/resources/enabled")
      )
    );
    expect(after.resources).toEqual([]);
  });

  it("restores enabled resources after the HTTP App is recreated", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-resources-http-config-"));
    const settingsStore = createJsonAgentSettingsStore(
      join(dir, "config.json")
    );
    const first = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      settingsStore,
    });

    const put = await first.handler.handle(
      new Request("http://127.0.0.1:8787/v1/resources/enabled/demo-skill", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "skill",
          version: "1.0.0",
          source: "thebe://skills/demo-skill",
        }),
      })
    );
    expect(put.status).toBe(200);

    const second = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      settingsStore,
    });
    const listed = await json(
      await second.handler.handle(
        new Request("http://127.0.0.1:8787/v1/resources/enabled")
      )
    );

    expect(listed.resources).toEqual([
      expect.objectContaining({
        identity: "demo-skill",
        kind: "skill",
      }),
    ]);
  });

  it("captures enabled resources as a durable resource-list Artifact", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-resource-artifact-http-"));
    const settingsStore = createJsonAgentSettingsStore(
      join(dir, "config.json")
    );
    const first = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      agentStoreDir: join(dir, "agent"),
      settingsStore,
    });

    const put = await first.handler.handle(
      new Request("http://127.0.0.1:8787/v1/resources/enabled/demo-skill", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "skill",
          version: "1.0.0",
          source: "thebe://skills/demo-skill",
        }),
      })
    );
    expect(put.status).toBe(200);

    const captured = await first.handler.handle(
      new Request("http://127.0.0.1:8787/v1/resources/enabled/artifact", {
        method: "POST",
      })
    );
    expect(captured.status).toBe(200);
    const artifact = await json(captured);
    expect(artifact).toEqual(
      expect.objectContaining({
        kind: "resource_list",
        title: "Enabled resources",
        contentType: "application/json",
      })
    );

    const artifactId = artifact.artifactId as string;
    const content = await json(
      await first.handler.handle(
        new Request(`http://127.0.0.1:8787/v1/artifacts/${artifactId}/content`)
      )
    );
    expect(JSON.parse(content.content as string)).toEqual({
      resources: [
        {
          identity: "demo-skill",
          kind: "skill",
          version: "1.0.0",
          source: "thebe://skills/demo-skill",
        },
      ],
    });

    await first.agent.quiesce();
    const blocked = await first.handler.handle(
      new Request("http://127.0.0.1:8787/v1/resources/enabled/artifact", {
        method: "POST",
      })
    );
    expect(blocked.status).toBe(503);
    await first.agent.unquiesce();

    const second = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      agentStoreDir: join(dir, "agent"),
      settingsStore,
    });
    const listed = await json(
      await second.handler.handle(
        new Request("http://127.0.0.1:8787/v1/artifacts?kind=resource_list")
      )
    );
    expect(listed.artifacts).toEqual([
      expect.objectContaining({ artifactId, kind: "resource_list" }),
    ]);
  });

  it("GET/PATCH permission mode", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
    });
    const got = await json(
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/settings/permissions")
      )
    );
    expect(got.mode).toBe("manual");
    const patched = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/settings/permissions", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "plan" }),
      })
    );
    expect(patched.status).toBe(200);
    expect((await json(patched)).mode).toBe("plan");
    expect(app.agent.permissionMode()).toBe("plan");
  });

  it("OpenAPI names the new product paths and schemas", async () => {
    const spec = await createThebeHttpHandler({ version: "0.1.0" }).handle(
      new Request("http://127.0.0.1:8787/openapi.json")
    );
    const body = (await spec.json()) as OpenApiDocument;
    const paths = [
      "/v1/capabilities/{id}/invoke",
      "/v1/capabilities/runs",
      "/v1/capabilities/runs/{runId}",
      "/v1/capabilities/runs/{runId}/log",
      "/v1/subagents",
      "/v1/subagents/profiles",
      "/v1/subagents/{runId}",
      "/v1/subagents/{runId}/cancel",
      "/v1/subagents/{runId}/log",
      "/v1/permissions",
      "/v1/permissions/{id}",
      "/v1/permissions/{id}/resolve",
      "/v1/skills",
      "/v1/skills/{name}",
      "/v1/extensions/mcp/servers",
      "/v1/extensions/mcp/servers/{name}",
      "/v1/extensions/mcp/tools",
      "/v1/resources/enabled",
      "/v1/resources/enabled/{id}",
      "/v1/resources/enabled/artifact",
      "/v1/settings/permissions",
      "/v1/settings/agent",
    ];
    for (const path of paths) {
      expect(body.paths[path], path).toBeDefined();
    }
    const schemas = body.components.schemas;
    for (const name of [
      "HomelabCapability",
      "CapabilityInvokeResult",
      "CapabilityRun",
      "CapabilityRunList",
      "ProductWorker",
      "PendingPermission",
      "PermissionResolution",
      "Skill",
      "McpServer",
      "McpTool",
      "EnabledResource",
      "PermissionModeSettings",
      "AgentSettings",
      "AgentSettingsPatch",
    ]) {
      expect(schemas[name], name).toBeDefined();
      expect(schemas[name]?.type).toBe("object");
    }
    const capabilityRun = schemas.CapabilityRun as {
      properties?: {
        status?: { enum?: string[] };
        recovery?: { enum?: string[] };
      };
    };
    expect(capabilityRun.properties?.status?.enum).toContain("interrupted");
    expect(capabilityRun.properties?.recovery?.enum).toEqual([
      "restored",
      "interrupted",
    ]);
    const invokePost = body.paths["/v1/capabilities/{id}/invoke"]?.post as {
      responses?: Record<
        string,
        { content?: { "application/json"?: { schema?: unknown } } }
      >;
    };
    expect(JSON.stringify(invokePost.responses?.["200"])).toContain(
      "CapabilityInvokeResult"
    );
    const invokeResult = schemas.CapabilityInvokeResult as {
      properties?: { artifactId?: { type?: string } };
    };
    expect(invokeResult.properties?.artifactId).toEqual(
      expect.objectContaining({ type: "string" })
    );
    expect(
      body.paths["/v1/extensions/mcp/servers/{name}"]?.patch
    ).toBeDefined();
    expect(
      body.paths["/v1/extensions/mcp/servers/{name}"]?.delete
    ).toBeDefined();
    expect(schemas.McpServerPatch).toMatchObject({
      oneOf: [{ required: ["enabled"] }, { required: ["tool", "toolEnabled"] }],
    });
  });

  it("advertises product capability categories for infrastructure and photos", async () => {
    const spec = await createThebeHttpHandler({ version: "0.1.0" }).handle(
      new Request("http://127.0.0.1:8787/openapi.json")
    );
    const body = (await spec.json()) as OpenApiDocument;
    const capability = body.components.schemas.HomelabCapability as {
      properties?: { category?: { enum?: string[] } };
    };

    expect(capability.properties?.category?.enum).toEqual(
      expect.arrayContaining(["compute", "storage", "network", "photos"])
    );
  });

  it("never returns MCP credentials or a probe result in the server list", async () => {
    const mcp = {
      async listTools() {
        return [];
      },
      async listServers() {
        return [
          {
            name: "notes",
            command: "notes-mcp",
            env: { API_KEY: "must-not-leak" },
            headers: { authorization: "Bearer must-not-leak" },
            status: "configured",
          } as never,
        ];
      },
      async setServerEnabled() {
        return undefined;
      },
      async invokeTool() {
        return "ok";
      },
      close() {},
    };
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      mcp,
    });
    const handler = createThebeHttpHandler({ version: "0.1.0", agent });
    const response = await handler.handle(
      new Request("http://127.0.0.1:8787/v1/extensions/mcp/servers")
    );
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({
      servers: [
        {
          name: "notes",
          command: "notes-mcp",
          status: "configured",
          availability: { state: "needs_connection", reason: "not_checked" },
        },
      ],
    });
    expect(body).not.toContain("must-not-leak");
    const check = await handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/extensions/mcp/servers/notes/check",
        { method: "POST" }
      )
    );
    expect(check.status).toBe(404);
  });

  it("disables a builtin-only skill with 200 and rejects malformed percent-encoding with 400", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-skill-builtin-"));
    const settingsPath = join(dir, "config.json");
    await writeFile(
      settingsPath,
      JSON.stringify({
        enabledResources: [
          {
            identity: "builtin",
            version: "1",
            source: "thebe://skills/builtin",
            kind: "skill",
          },
        ],
      })
    );
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      workspacePath: dir,
      settingsStore: createJsonAgentSettingsStore(settingsPath),
    });

    const disabledRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/skills/builtin", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      })
    );
    expect(disabledRes.status).toBe(200);
    expect(await json(disabledRes)).toMatchObject({
      name: "builtin",
      scope: "builtin",
      enabled: false,
    });
    expect(
      JSON.parse(await readFile(settingsPath, "utf8")).enabledResources
    ).toEqual([]);

    for (const [method, path] of [
      ["GET", "/v1/skills/%E0"],
      ["PATCH", "/v1/skills/%E0"],
      ["PATCH", "/v1/extensions/mcp/servers/%E0"],
      ["DELETE", "/v1/extensions/mcp/servers/%E0"],
    ] as const) {
      const bad = await app.handler.handle(
        new Request(`http://127.0.0.1:8787${path}`, {
          method,
          ...(method === "PATCH"
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ enabled: false }),
              }
            : {}),
        })
      );
      expect(bad.status).toBe(400);
      expect(await json(bad)).toMatchObject({
        ok: false,
        code: "invalid_body",
      });
    }
    app.agent.closeMcp();
  });
});
