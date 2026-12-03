import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { createThebeHttpHandler } from "./handler.ts";
import { requestHostAllowed } from "./security.ts";

const CONTENT_TYPES = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
} as const;

type AssetExtension = keyof typeof CONTENT_TYPES;

const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The main listener serves the browser shell; the Agent API still owns all data and authentication. */
export function withAdminWeb(
  api: ReturnType<typeof createThebeHttpHandler>,
  assetsDir: string,
  allowedHosts: Iterable<string>
): ReturnType<typeof createThebeHttpHandler> {
  const hosts = new Set(allowedHosts);
  return {
    async handle(request) {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path !== "/admin" && !path.startsWith("/admin/")) {
        return api.handle(request);
      }
      if (!requestHostAllowed(request.headers.get("host") ?? url.host, hosts)) {
        return new Response(null, { status: 403 });
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, {
          status: 405,
          headers: { allow: "GET, HEAD" },
        });
      }
      if (path === "/admin") {
        return new Response(null, {
          status: 308,
          headers: { location: "/admin/" },
        });
      }

      const entryPage = path === "/admin/";
      const filePath = entryPage ? "index.html" : path.slice("/admin/".length);
      if (
        !entryPage &&
        (filePath.includes("..") ||
          !/^assets\/[\w.-]+-[\w-]{8}\.(js|css|svg|png|woff2|woff|ttf)$/.test(
            filePath
          ))
      ) {
        return new Response(null, { status: 404 });
      }
      const extension = (
        entryPage ? "html" : filePath.slice(filePath.lastIndexOf(".") + 1)
      ) as AssetExtension;
      const contentType = CONTENT_TYPES[extension];
      let file: Buffer;
      try {
        file = await readFile(join(assetsDir, filePath));
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return new Response(null, { status: 404 });
        }
        throw error;
      }
      return new Response(
        request.method === "HEAD" ? null : new Uint8Array(file),
        {
          headers: {
            "cache-control": entryPage
              ? "no-store"
              : "public, max-age=31536000, immutable",
            "content-security-policy": CONTENT_SECURITY_POLICY,
            "content-type": contentType,
            "referrer-policy": "no-referrer",
            "x-content-type-options": "nosniff",
          },
        }
      );
    },
  };
}
