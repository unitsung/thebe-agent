import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export function swaggerUiHtml(version: string): string {
  const safeVersion = version.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character
  );
  const title = `Thebe Agent API ${safeVersion}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/docs/swagger-ui.css"></head>
<body><div id="swagger-ui"></div><script src="/docs/swagger-ui-bundle.js"></script>
<script src="/docs/swagger-ui-init.js"></script></body></html>`;
}

const require = createRequire(import.meta.url);
const swaggerUiDirectory = dirname(
  require.resolve("swagger-ui-dist/package.json")
);
const swaggerUiInitScript =
  "window.ui=SwaggerUIBundle({url:'/openapi.json',dom_id:'#swagger-ui',deepLinking:true,persistAuthorization:true});";
const swaggerAssets: Record<string, { file: string; contentType: string }> = {
  "/docs/swagger-ui.css": {
    file: "swagger-ui.css",
    contentType: "text/css; charset=utf-8",
  },
  "/docs/swagger-ui-bundle.js": {
    file: "swagger-ui-bundle.js",
    contentType: "text/javascript; charset=utf-8",
  },
  "/docs/swagger-ui-standalone-preset.js": {
    file: "swagger-ui-standalone-preset.js",
    contentType: "text/javascript; charset=utf-8",
  },
  "/docs/favicon-32x32.png": {
    file: "favicon-32x32.png",
    contentType: "image/png",
  },
  "/docs/favicon-16x16.png": {
    file: "favicon-16x16.png",
    contentType: "image/png",
  },
};

/** Serve only the known Swagger UI assets; arbitrary filesystem paths are never accepted. */
export function swaggerUiAsset(path: string): Response | undefined {
  if (path === "/docs/swagger-ui-init.js") {
    return new Response(swaggerUiInitScript, {
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400, immutable",
        "x-content-type-options": "nosniff",
      },
    });
  }
  const asset = swaggerAssets[path];
  if (!asset) return undefined;
  return new Response(readFileSync(join(swaggerUiDirectory, asset.file)), {
    headers: {
      "content-type": asset.contentType,
      "cache-control": "public, max-age=86400, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
