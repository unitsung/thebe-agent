import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withAdminWeb } from "./admin-web.ts";
import { createThebeHttpHandler } from "./handler.ts";
import { createMcpOnlyHandler } from "./http-helpers.ts";

const origin = "http://127.0.0.1";
const token = "admin-test-token";

describe("Agent Web on the main listener", () => {
  let dir: string;
  let handle: (request: Request) => Promise<Response>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "thebe-admin-"));
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "index.html"), "<title>Thebe Agent</title>");
    await writeFile(join(dir, "assets", "index-abc123_d.js"), "export {}");
    await writeFile(join(dir, "assets", "index-abc123_d.css"), "body {}");
    await writeFile(
      join(dir, "assets", "prism-c.min-abc123_d.js"),
      "export {}"
    );
    await writeFile(
      join(dir, "assets", "KaTeX_Main-Regular-abc123_d.woff2"),
      "woff2-bytes"
    );
    await writeFile(
      join(dir, "assets", "KaTeX_Main-Regular-abc123_d.woff"),
      "woff-bytes"
    );
    await writeFile(
      join(dir, "assets", "KaTeX_Main-Regular-abc123_d.ttf"),
      "ttf-bytes"
    );
    await writeFile(
      join(dir, "assets", "thebe-icon-abc123_d.svg"),
      "<svg></svg>"
    );
    await writeFile(join(dir, "assets", "thebe-icon-abc123_d.png"), "png");
    await writeFile(join(dir, "private.txt"), "not a public asset");
    handle = withAdminWeb(
      createThebeHttpHandler({ version: "test", token }),
      dir,
      ["127.0.0.1"]
    ).handle;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("serves the shell without a token and locks resource loading to its origin", async () => {
    const redirect = await handle(new Request(`${origin}/admin`));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toBe("/admin/");

    const shell = await handle(new Request(`${origin}/admin/`));
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain("Thebe Agent");
    expect(shell.headers.get("content-security-policy")).toContain(
      "connect-src 'self'"
    );
    expect(shell.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'"
    );
    expect(shell.headers.get("cache-control")).toBe("no-store");

    const head = await handle(
      new Request(`${origin}/admin/`, { method: "HEAD" })
    );
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await head.text()).toBe("");
  });

  it("serves only fingerprinted JS, CSS, and font assets from its asset directory", async () => {
    for (const [assetPath, expectedType] of [
      ["assets/index-abc123_d.js", "text/javascript; charset=utf-8"],
      ["assets/index-abc123_d.css", "text/css; charset=utf-8"],
      ["assets/prism-c.min-abc123_d.js", "text/javascript; charset=utf-8"],
      ["assets/KaTeX_Main-Regular-abc123_d.woff2", "font/woff2"],
      ["assets/KaTeX_Main-Regular-abc123_d.woff", "font/woff"],
      ["assets/KaTeX_Main-Regular-abc123_d.ttf", "font/ttf"],
      ["assets/thebe-icon-abc123_d.svg", "image/svg+xml"],
      ["assets/thebe-icon-abc123_d.png", "image/png"],
    ]) {
      const response = await handle(
        new Request(`${origin}/admin/${assetPath}`)
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(expectedType);
      expect(response.headers.get("cache-control")).toContain("immutable");
    }
    for (const path of [
      "/admin/private.txt",
      "/admin/assets/missing-abc123_d.js",
      "/admin/assets/index.js",
      "/admin/assets/prism-c.min.js",
      "/admin/assets/..index-abc123_d.js",
      "/admin/assets/%2e%2e%2fprivate.txt",
      "/admin/assets/KaTeX_Main-Regular.woff2",
    ]) {
      expect((await handle(new Request(`${origin}${path}`))).status).toBe(404);
    }
  });

  it("gates the browser origin by Host and keeps Agent API authentication", async () => {
    expect(
      (await handle(new Request("http://rebound.example/admin/"))).status
    ).toBe(403);
    const write = await handle(
      new Request(`${origin}/admin/`, { method: "POST" })
    );
    expect(write.status).toBe(405);
    expect(write.headers.get("allow")).toBe("GET, HEAD");

    expect((await handle(new Request(`${origin}/v1/health`))).status).toBe(401);
    expect(
      (
        await handle(
          new Request(`${origin}/v1/health`, {
            headers: { "X-Thebe-Token": token },
          })
        )
      ).status
    ).toBe(200);
    const mcpOnly = createMcpOnlyHandler({ handle });
    expect((await mcpOnly.handle(new Request(`${origin}/admin/`))).status).toBe(
      404
    );
  });
});
