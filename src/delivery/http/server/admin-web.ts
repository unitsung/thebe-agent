import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { createThebeHttpHandler } from "../handler.ts";
import { requestHostAllowed } from "../access/security.ts";

const CONTENT_TYPES = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
} as const;

type AssetExtension = keyof typeof CONTENT_TYPES;

const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  // Semi JsonViewer runs its bundled JSON parser in a Blob worker.
  // Posters are fetched with the token header, then shown from a Blob URL.
  "worker-src blob:; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The main listener serves the browser shell; the Agent API still owns all data and authentication. */
export function withAdminWeb(
  api: ReturnType<typeof createThebeHttpHandler>,
  assetsDir: string,
  allowedHosts: Iterable<string>
): ReturnType<typeof createThebeHttpHandler> {
  return createWebHandler(api, assetsDir, allowedHosts, false);
}

/**
 * A dedicated web port: `/` opens the browser shell, so the port itself is the
 * entry point. API routes are forwarded unchanged, keeping the shell's
 * same-origin `/v1` calls working.
 */
export function withWebFrontDoor(
  api: ReturnType<typeof createThebeHttpHandler>,
  assetsDir: string,
  allowedHosts: Iterable<string>
): ReturnType<typeof createThebeHttpHandler> {
  return createWebHandler(api, assetsDir, allowedHosts, true);
}

type HttpHandler = ReturnType<typeof createThebeHttpHandler>;

/** In split mode only this exact Web origin can read API responses in a browser. */
export function splitAdminListeners(
  api: HttpHandler,
  assetsDir: string,
  allowedHosts: Iterable<string>,
  webOrigin: string,
  apiPort: number
) {
  const web = new URL(webOrigin);
  const endpoint = new URL(webOrigin);
  endpoint.port = String(apiPort);
  const missing: HttpHandler = {
    async handle() {
      return new Response(null, { status: 404 });
    },
  };
  const shell = createWebHandler(
    missing,
    assetsDir,
    allowedHosts,
    true,
    endpoint
  );
  const browser: HttpHandler = {
    async handle(request) {
      const host = request.headers.get("host") ?? new URL(request.url).host;
      if (host !== web.host) return new Response(null, { status: 403 });
      return shell.handle(request);
    },
  };
  const main: HttpHandler = {
    async handle(request) {
      const url = new URL(request.url);
      if (
        url.pathname === "/web" ||
        url.pathname.startsWith("/web/") ||
        url.pathname === "/admin" ||
        url.pathname.startsWith("/admin/")
      ) {
        return new Response(null, { status: 404 });
      }
      const origin = request.headers.get("origin");
      if (!origin || !url.pathname.startsWith("/v1/"))
        return api.handle(request);
      const host = request.headers.get("host") ?? url.host;
      if (origin !== webOrigin || host !== endpoint.host) {
        if (origin === url.origin && host === url.host)
          return api.handle(request);
        return new Response(null, { status: 403 });
      }
      // Invitations bind the phone to the API origin, not the UI listener.
      // Translate only after verifying the configured browser origin and Host.
      if (
        url.pathname === "/v1/push/invitations" &&
        request.method === "POST"
      ) {
        const headers = new Headers(request.headers);
        headers.set("origin", endpoint.origin);
        request = new Request(request, { headers });
      }
      const response =
        request.method === "OPTIONS"
          ? new Response(null, {
              status: 204,
              headers: {
                "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE",
                "access-control-allow-headers": "Content-Type, X-Thebe-Token",
              },
            })
          : await api.handle(request);
      response.headers.set("access-control-allow-origin", webOrigin);
      if (response.headers.has("X-Thebe-Chat-Threads"))
        response.headers.append(
          "access-control-expose-headers",
          "X-Thebe-Chat-Threads, X-Thebe-Chat-Management"
        );
      response.headers.append("vary", "Origin");
      return response;
    },
  };
  return { main, browser };
}

function createWebHandler(
  api: ReturnType<typeof createThebeHttpHandler>,
  assetsDir: string,
  allowedHosts: Iterable<string>,
  frontDoor: boolean,
  endpoint?: URL
): ReturnType<typeof createThebeHttpHandler> {
  const hosts = new Set(allowedHosts);
  return {
    async handle(request) {
      const url = new URL(request.url);
      const path = url.pathname;
      const isRootFrontDoor = frontDoor && path === "/";
      const isWeb = path === "/web" || path.startsWith("/web/");
      const isLegacyAdmin = path === "/admin" || path.startsWith("/admin/");
      if (!isWeb && !isLegacyAdmin && !isRootFrontDoor) {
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
      if (isRootFrontDoor) {
        return new Response(null, {
          status: 308,
          headers: { location: `/web/${url.search}` },
        });
      }
      if (isLegacyAdmin) {
        // Old bookmarks and docs keep working: every /admin path moves to /web.
        const rest = path === "/admin" ? "/" : path.slice("/admin".length);
        return new Response(null, {
          status: 308,
          headers: { location: `/web${rest}${url.search}` },
        });
      }
      if (path === "/web") {
        return new Response(null, {
          status: 308,
          headers: { location: `/web/${url.search}` },
        });
      }

      const entryPage = path === "/web/";
      const filePath = entryPage ? "index.html" : path.slice("/web/".length);
      if (
        !entryPage &&
        (filePath.includes("..") ||
          !/^assets\/[\w.-]+-[\w-]{8}\.(js|css|svg|png|ico|woff2|woff|ttf)$/.test(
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
        return new Response(null, { status: 500 });
      }
      if (entryPage && endpoint) {
        file = Buffer.from(
          file
            .toString("utf8")
            .replace(
              "</head>",
              `<meta name="thebe-api-port" content="${endpoint.port}"></head>`
            )
        );
      }
      return new Response(
        request.method === "HEAD" ? null : new Uint8Array(file),
        {
          headers: {
            "cache-control": entryPage
              ? "no-store"
              : "public, max-age=31536000, immutable",
            "content-security-policy": endpoint
              ? CONTENT_SECURITY_POLICY.replace(
                  "connect-src 'self'",
                  `connect-src ${endpoint.origin}`
                )
              : CONTENT_SECURITY_POLICY,
            "content-type": contentType,
            "referrer-policy": "no-referrer",
            "x-content-type-options": "nosniff",
          },
        }
      );
    },
  };
}
