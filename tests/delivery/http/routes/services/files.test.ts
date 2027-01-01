import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  stat,
  symlink,
  truncate,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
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
  async function fixture() {
    const dir = await mkdtemp(join(tmpdir(), "thebe-outputs-"));
    onTestFinished(() => rm(dir, { force: true, recursive: true }));
    const outputDirectory = join(dir, "outputs");
    const storage = join(dir, "storage");
    await mkdir(storage);
    await mkdir(outputDirectory);
    const files = createFilesService({
      outputDirectory,
      storage: {
        snapshot: () => ({
          providers: [
            createFilesProvider({
              type: "local",
              id: "share",
              roots: [storage],
            }),
          ],
        }),
      },
    });
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
      workspacePath: dir,
      outputDirectory,
      files,
    });
    const call = (path: string, body?: unknown) =>
      app.handler.handle(
        new Request(
          "http://localhost/v1/files" + path,
          body === undefined
            ? {}
            : {
                method: path === "/mkdir" ? "POST" : "DELETE",
                body: JSON.stringify(body),
              }
        )
      );
    return { dir, storage, outputDirectory, files, call };
  }

  it("omits link aliases and refuses linked roots, reads and recursive deletion", async () => {
    const { dir, outputDirectory, files, call } = await fixture();
    await mkdir(join(outputDirectory, "sub"));
    const outside = join(dir, "secret");
    await writeFile(outside, "private");
    await link(outside, join(outputDirectory, "hard"));
    await symlink(outside, join(outputDirectory, "sub", "nested"));
    await symlink(join(outputDirectory, "sub"), join(outputDirectory, "alias"));
    expect((await files.list({})).entries.map((e) => e.name)).toEqual(["sub"]);
    for (const path of [
      "hard",
      "sub/nested",
      "alias/nested",
      "..%2Fsecret",
      "sub%5Cnested",
    ]) {
      for (const route of ["read", "download"]) {
        const response = await call("/" + route + "?path=" + path);
        expect(response.status).toBe(400);
        expect(await response.text()).not.toContain(dir);
      }
    }
    expect((await call("/list?path=alias")).status).toBe(400);
    for (const name of ["sub", "hard", "alias"])
      expect((await call("", { names: [name], recursive: true })).status).toBe(
        400
      );
    expect(await readFile(outside, "utf8")).toBe("private");
    const linked = createFilesService({
      outputDirectory: join(outputDirectory, "alias"),
    });
    await expect(linked.list({})).rejects.toThrow();
    await expect(linked.mkdir({ path: "child" })).rejects.toThrow();
  });

  it("checks every selected revision before removing any item and rejects stale downloads and replays", async () => {
    const { outputDirectory, files, call } = await fixture();
    await writeFile(join(outputDirectory, "one"), "v1");
    await writeFile(join(outputDirectory, "two"), "v2");
    const { entries } = await files.list({});
    const expected = entries.map(({ name, revision }) => ({ name, revision }));
    const body = { names: ["one", "two"], expected };
    expect(
      (await call("/download?path=two&revision=" + expected[1]!.revision))
        .status
    ).toBe(200);
    await writeFile(join(outputDirectory, "two"), "new content");
    for (const route of ["read", "download"]) {
      const result = await call(
        "/" + route + "?path=two&revision=" + expected[1]!.revision
      );
      expect(result.status).toBe(409);
      expect(await result.json()).toMatchObject({ code: "file_changed" });
    }
    expect((await call("", body)).status).toBe(409);
    expect((await files.list({})).total).toBe(2);
    const single = {
      names: ["one"],
      expectedModifiedAt: entries[0]!.modifiedAt,
    };
    expect(
      (
        await call("", {
          ...single,
          expectedModifiedAt: "2020-01-01T00:00:00.000Z",
        })
      ).status
    ).toBe(409);
    expect(await (await call("", single)).json()).toEqual({
      ok: true,
      removed: ["one"],
    });
    expect((await call("", single)).status).toBe(409);
    await files.mkdir({ path: "a/b" });
    const [folder] = (await files.list({})).entries;
    const nested = {
      names: ["a"],
      expected: [{ name: "a", revision: folder!.revision }],
    };
    expect((await call("", nested)).status).toBe(400);
    expect(
      await (await call("", { ...nested, recursive: true })).json()
    ).toEqual({ ok: true, removed: ["a"] });
  });

  it("rejects malformed batches without trimming names or changing the backend", async () => {
    const { files, outputDirectory, storage, call } = await fixture();
    expect(files.listBackends().backends).toMatchObject([
      { id: "outputs", guardedRemove: true, canDownload: true },
      { id: "share", guardedRemove: false, canDownload: false },
    ]);
    await writeFile(join(outputDirectory, "keep"), "output");
    await writeFile(join(storage, "keep"), "storage");
    for (const body of [
      { names: [" keep "] },
      { names: ["keep", null] },
      { names: ["keep", "keep"] },
      { names: ["keep", ".."] },
      { dir: null },
      { backend: false },
      { backend: "" },
      { expected: [] },
      { expected: [{ name: "other", revision: "a".repeat(64) }] },
      { recursive: "false" },
      { backend: "share", dir: storage, names: ["keep "] },
      {
        backend: "share",
        dir: storage,
        expectedModifiedAt: new Date().toISOString(),
      },
    ]) {
      expect((await call("", { names: ["keep"], ...body })).status).toBe(400);
    }
    expect(await readFile(join(outputDirectory, "keep"), "utf8")).toBe(
      "output"
    );
    expect(await readFile(join(storage, "keep"), "utf8")).toBe("storage");
    expect((await call("/download?backend=share&path=keep")).status).toBe(400);
    expect((await files.list({ backend: "share" })).entries[0]?.path).toBe(
      storage
    );
  });

  it("limits preview reads and rejects oversized downloads", async () => {
    const { call, outputDirectory } = await fixture();
    const path = join(outputDirectory, "report.txt");
    await writeFile(path, Buffer.alloc(600 * 1024, 97));
    const preview = await call("/read?path=report.txt");
    expect(await preview.json()).toMatchObject({
      truncated: true,
      size: 600 * 1024,
      content: "a".repeat(512 * 1024),
    });
    await truncate(path, 100 * 1024 * 1024 + 1);
    for (const route of ["read", "download"])
      expect((await call("/" + route + "?path=report.txt")).status).toBe(400);
  });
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
