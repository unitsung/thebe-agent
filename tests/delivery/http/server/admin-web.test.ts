import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  splitAdminListeners,
  withAdminWeb,
  withWebFrontDoor,
} from "../../../../src/delivery/http/server/admin-web.ts";
import { createThebeHttpHandler } from "../../../../src/delivery/http/handler.ts";
import { createMcpOnlyHandler } from "../../../../src/delivery/http/http-helpers.ts";

import {
  oauthPublicHosts,
  resolveOAuthConfig,
} from "../../../../src/delivery/http/oauth/config.ts";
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

  it("keeps API routes off the Web listener and serves no UI on the API listener", async () => {
    const web = origin + ":8789";
    const endpoint = origin + ":8787";
    const api = createThebeHttpHandler({ version: "test", token });
    const { browser, main } = splitAdminListeners(
      api,
      dir,
      ["127.0.0.1"],
      web,
      8787
    );
    await writeFile(join(dir, "index.html"), "<head></head>");
    const page = await browser.handle(new Request(web + "/web/"));
    expect(await page.text()).toContain('name="thebe-api-port" content="8787"');
    expect(page.headers.get("content-security-policy")).toContain(
      "worker-src blob:;"
    );
    expect(page.headers.get("content-security-policy")).toContain(
      "script-src 'self';"
    );
    expect(page.headers.get("content-security-policy")).toContain(
      "connect-src " + endpoint
    );
    expect((await browser.handle(new Request(web + "/v1/health"))).status).toBe(
      404
    );
    expect((await main.handle(new Request(endpoint + "/web/"))).status).toBe(
      404
    );
    expect(
      (
        await main.handle(
          new Request(endpoint + "/v1/health", {
            headers: { "X-Thebe-Token": token },
          })
        )
      ).status
    ).toBe(200);
  });

  it("accepts only the configured browser origin and still requires credentials", async () => {
    const web = origin + ":8789";
    const url = origin + ":8787/v1/health";
    const { main } = splitAdminListeners(
      createThebeHttpHandler({ version: "test", token }),
      dir,
      [],
      web,
      8787
    );
    const preflight = await main.handle(
      new Request(url, { method: "OPTIONS", headers: { origin: web } })
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(web);
    expect(
      (await main.handle(new Request(url, { headers: { origin: web } }))).status
    ).toBe(401);
    const other = await main.handle(
      new Request(url, { headers: { origin: origin + ":8790" } })
    );
    expect(other.status).toBe(403);
    expect(other.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("exposes thread capability only to the configured Web listener", async () => {
    const web = origin + ":8789";
    const { main } = splitAdminListeners(
      {
        handle: async () =>
          new Response(null, {
            headers: {
              "X-Thebe-Chat-Threads": "1",
              "X-Thebe-Chat-Management": "1",
            },
          }),
      },
      dir,
      [],
      web,
      8787
    );
    const read = (originHeader: string) =>
      main.handle(
        new Request(origin + ":8787/v1/main-session", {
          headers: { origin: originHeader },
        })
      );
    const chat = await read(web);
    expect(chat.headers.get("access-control-expose-headers")).toContain(
      "X-Thebe-Chat-Threads"
    );
    expect(chat.headers.get("X-Thebe-Chat-Threads")).toBe("1");
    expect(chat.headers.get("access-control-expose-headers")).toContain(
      "X-Thebe-Chat-Management"
    );
    expect(chat.headers.get("X-Thebe-Chat-Management")).toBe("1");
    expect((await read(origin + ":8790")).status).toBe(403);
  });

  it("serves the shell at /web without a token and moves old /admin links", async () => {
    const redirect = await handle(new Request(`${origin}/web`));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toBe("/web/");

    const legacy = await handle(new Request(`${origin}/admin`));
    expect(legacy.status).toBe(308);
    expect(legacy.headers.get("location")).toBe("/web/");
    const legacyAsset = await handle(
      new Request(`${origin}/admin/assets/index-abc123_d.js?v=1`)
    );
    expect(legacyAsset.headers.get("location")).toBe(
      "/web/assets/index-abc123_d.js?v=1"
    );

    const shell = await handle(new Request(`${origin}/web/`));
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
      new Request(`${origin}/web/`, { method: "HEAD" })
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
      const response = await handle(new Request(`${origin}/web/${assetPath}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(expectedType);
      expect(response.headers.get("cache-control")).toContain("immutable");
    }
    for (const path of [
      "/web/private.txt",
      "/web/assets/missing-abc123_d.js",
      "/web/assets/index.js",
      "/web/assets/prism-c.min.js",
      "/web/assets/..index-abc123_d.js",
      "/web/assets/%2e%2e%2fprivate.txt",
      "/web/assets/KaTeX_Main-Regular.woff2",
    ]) {
      expect((await handle(new Request(`${origin}${path}`))).status).toBe(404);
    }
  });

  it("gates the browser origin by Host and keeps Agent API authentication", async () => {
    expect(
      (await handle(new Request("http://rebound.example/web/"))).status
    ).toBe(403);
    const write = await handle(
      new Request(`${origin}/web/`, { method: "POST" })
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
    expect((await mcpOnly.handle(new Request(`${origin}/web/`))).status).toBe(
      404
    );
  });
});

describe("Agent Web on a dedicated web port", () => {
  let dir: string;
  let front: (request: Request) => Promise<Response>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "thebe-web-port-"));
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "index.html"), "<title>Thebe Agent</title>");
    await writeFile(join(dir, "assets", "index-abc123_d.js"), "export {}");
    front = withWebFrontDoor(
      createThebeHttpHandler({ version: "test", token }),
      dir,
      ["127.0.0.1"]
    ).handle;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("accepts OAuth issuer and resource hosts on both web listeners and checks explicit Host before redirects", async () => {
    const config = resolveOAuthConfig({
      configDir: dir,
      env: {
        THEBE_OAUTH_ISSUER: "https://login.example",
        THEBE_MCP_RESOURCE_URL: "https://resource.example/mcp",
        THEBE_OAUTH_DYNAMIC_REGISTRATION: "true",
      },
    });
    const allowed = ["127.0.0.1", ...oauthPublicHosts(config!)];
    const api = createThebeHttpHandler({
      version: "test",
      token,
      allowedHosts: allowed,
    });
    for (const wrap of [withAdminWeb, withWebFrontDoor]) {
      const web = wrap(api, dir, allowed);
      for (const host of ["login.example", "resource.example"]) {
        expect(
          (await web.handle(new Request("https://" + host + "/web/"))).status
        ).toBe(200);
      }
    }
    const denied = await front(
      new Request(origin + "/", { headers: { host: "unknown.example" } })
    );
    expect(denied.status).toBe(403);
    expect(denied.headers.has("location")).toBe(false);
  });
  it("keeps asset read failures private on HEAD requests", async () => {
    await mkdir(join(dir, "assets", "broken-abc123_d.js"));
    const result = await front(
      new Request(origin + "/web/assets/broken-abc123_d.js", { method: "HEAD" })
    );
    expect(result.status).toBe(500);
    expect(await result.text()).toBe("");
    expect(JSON.stringify([...result.headers])).not.toContain(dir);
  });
  it("opens the shell from the bare port and keeps same-origin API calls working", async () => {
    const root = await front(new Request(`${origin}/`));
    expect(root.status).toBe(308);
    expect(root.headers.get("location")).toBe("/web/");

    const shell = await front(new Request(`${origin}/web/`));
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain("Thebe Agent");

    const asset = await front(
      new Request(`${origin}/web/assets/index-abc123_d.js`)
    );
    expect(asset.status).toBe(200);

    expect((await front(new Request(`${origin}/v1/health`))).status).toBe(401);
    expect(
      (
        await front(
          new Request(`${origin}/v1/health`, {
            headers: { "X-Thebe-Token": token },
          })
        )
      ).status
    ).toBe(200);
    expect(
      (await front(new Request("http://rebound.example/web/"))).status
    ).toBe(403);
  });

  it("checks Host and method before front-door / redirect and hides non-ENOENT read errors", async () => {
    const forgedRoot = await front(new Request("http://rebound.example/"));
    expect(forgedRoot.status).toBe(403);
    expect(forgedRoot.headers.get("location")).toBeNull();

    const postRoot = await front(new Request(`${origin}/`, { method: "POST" }));
    expect(postRoot.status).toBe(405);
    expect(postRoot.headers.get("allow")).toBe("GET, HEAD");

    await mkdir(join(dir, "assets", "dirasset-abc123_d.js"));
    const errRes = await front(
      new Request(`${origin}/web/assets/dirasset-abc123_d.js`)
    );
    expect(errRes.status).toBe(500);
    expect(await errRes.text()).not.toContain(dir);
  });
});
