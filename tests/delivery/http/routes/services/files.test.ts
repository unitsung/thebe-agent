import { mkdir, mkdtemp, writeFile, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import { createFilesProvider } from "../../../../../src/app/config/storage-config.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFilesService } from "../../../../../src/app/services/files-service.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

function stubContainerProvider(): ContainerInfoProvider {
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

describe("Files HTTP & Artifact Preview", () => {
  it("keeps empty listings read-only and creates folders only under the output root", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-output-"));
    try {
      const outputDirectory = join(dir, "outputs");
      const files = createFilesService({ outputDirectory });
      expect((await files.list({})).entries).toEqual([]);
      await expect(stat(outputDirectory)).rejects.toMatchObject({
        code: "ENOENT",
      });
      await files.mkdir({ path: "reports/2027" });
      await symlink(dir, join(outputDirectory, "outside"), "junction");
      await expect(files.mkdir({ path: "outside/unwanted" })).rejects.toThrow();
      await expect(stat(join(dir, "unwanted"))).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect((await files.list({ path: "reports" })).entries[0]?.name).toBe(
        "2027"
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("inspects configured roots independently without exposing paths, identifiers or file bodies", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-roots-"));
    const root = join(dir, "share");
    await mkdir(join(root, "sub"), { recursive: true });
    await writeFile(join(root, "item.txt"), "private");
    await writeFile(join(root, "sub", "inside"), "nested");
    const local = createFilesProvider({
      type: "local",
      id: "local",
      roots: [root, join(dir, "missing")],
    });
    const files = createFilesService({
      outputDirectory: dir,
      storage: { snapshot: () => ({ providers: [local] }) },
    });
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
      workspacePath: dir,
      files,
    });
    const get = (scope: string) =>
      app.handler.handle(
        new Request("http://localhost/v1/files/inspection?scope=" + scope)
      );
    expect((await get("invalid")).status).toBe(400);
    expect(await (await get("files")).json()).toEqual({
      issues: 0,
      checks: [
        {
          label: "local · share",
          files: 1,
          folders: 1,
          bytes: 7,
          unknown: 0,
          limited: false,
          largest: [{ name: "item.txt", size: 7 }],
        },
        { label: "local · missing", unavailable: true },
      ],
    });
    expect(await (await get("space")).json()).toMatchObject({
      checks: [
        { totalBytes: expect.any(Number), availableBytes: expect.any(Number) },
        { unavailable: true },
      ],
    });
  });
  it("lists backends, creates dirs, reads HTML PPT artifacts, deletes files, and blocks traversal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-files-test-"));
    const outputDirectory = join(dir, "outputs");
    await mkdir(join(outputDirectory, "presentations"), { recursive: true });
    await writeFile(
      join(outputDirectory, "presentations", "demo.html"),
      "<!doctype html><html><body><h1>Demo Deck</h1></body></html>",
      "utf8"
    );
    await writeFile(
      join(outputDirectory, "presentations", "demo.pptx"),
      Buffer.from("PK\x03\x04demo-ooxml-payload", "binary")
    );

    const files = createFilesService({ outputDirectory });
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
      workspacePath: dir,
      outputDirectory,
      files,
    });

    const resBackends = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/files/backends")
    );
    expect(resBackends.status).toBe(200);
    const backendsBody = (await resBackends.json()) as {
      backends: Array<{ id: string }>;
    };
    expect(backendsBody.backends.map((b) => b.id)).toContain("outputs");

    const resMkdir = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/files/mkdir", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ backend: "outputs", path: "/reports" }),
      })
    );
    expect(resMkdir.status).toBe(200);

    const resList = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/files/list?backend=outputs&path=%2Fpresentations"
      )
    );
    expect(resList.status).toBe(200);
    const listBody = (await resList.json()) as {
      entries: Array<{ name: string; previewKind?: string }>;
    };
    expect(listBody.entries.map((e) => e.name).sort()).toEqual([
      "demo.html",
      "demo.pptx",
    ]);

    const resDownload = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/files/download?backend=outputs&path=%2Fpresentations%2Fdemo.pptx"
      )
    );
    expect(resDownload.status).toBe(200);
    expect(resDownload.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    );
    const dlBuf = Buffer.from(await resDownload.arrayBuffer());
    expect(dlBuf.subarray(0, 4).toString("binary")).toBe("PK\x03\x04");

    const resRead = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/files/read?backend=outputs&path=%2Fpresentations%2Fdemo.html"
      )
    );
    expect(resRead.status).toBe(200);
    const readBody = (await resRead.json()) as {
      previewKind: string;
      content: string;
    };
    expect(readBody.previewKind).toBe("html");
    expect(readBody.content).toContain("Demo Deck");

    // Traversal rejected
    const resEscape = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/files/read?backend=outputs&path=%2F..%2Fsecret.txt"
      )
    );
    expect(resEscape.status).toBe(400);

    // Delete works
    const resDel = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/files", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          backend: "outputs",
          dir: "/presentations",
          names: ["demo.html"],
        }),
      })
    );
    expect(resDel.status).toBe(200);
  });
});
