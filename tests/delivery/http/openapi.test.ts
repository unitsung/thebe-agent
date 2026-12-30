import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect } from "vitest";
import {
  createOpenApiDocument,
  swaggerUiHtml,
} from "../../../src/delivery/http/openapi.ts";
import { PRODUCT_HTTP_PATH } from "../../../src/delivery/http/http-helpers.ts";

const {
  info,
  paths,
  components: { schemas },
} = createOpenApiDocument("test");

it("documents the opt-in classifier and the separate comparison on decision reads", () => {
  expect(schemas.Policy).toMatchObject({
    properties: { classifier: { required: ["providerId", "modelId"] } },
  });
  expect(schemas.PolicyInput).toMatchObject({
    properties: { classifier: { nullable: true } },
  });
  expect(schemas.Decision).toHaveProperty("properties.classifierComparison");
});

it("identifies Thebe Agent in the HTTP reference and its page title", () => {
  expect(info.title).toBe("Thebe Agent HTTP API");
  expect(swaggerUiHtml("test")).toContain(
    "<title>Thebe Agent API test</title>"
  );
});

it("documents product route literals, named roots and segment dispatch", () => {
  const dir = fileURLToPath(
    new URL("../../../src/delivery/http/routes/", import.meta.url)
  );
  const documented = Object.keys(paths);
  const missing = new Set<string>();
  for (const root of Object.values(PRODUCT_HTTP_PATH)) {
    if (
      !documented.some((path) => path === root || path.startsWith(root + "/"))
    )
      missing.add(root);
  }
  for (const file of readdirSync(dir, {
    recursive: true,
    encoding: "utf8",
  }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
    const source = readFileSync(join(dir, file), "utf8");
    const base = source.match(/const base = PRODUCT_HTTP_PATH\.(\w+)/)?.[1];
    const expanded = source.replaceAll(
      /\$\{(base|PRODUCT_HTTP_PATH\.(\w+))\}/g,
      (_, expr, key) =>
        PRODUCT_HTTP_PATH[(key ?? base) as keyof typeof PRODUCT_HTTP_PATH] ??
        expr
    );
    for (const [literal] of expanded.matchAll(
      /(?<=["`])\/v1\/[\w/-]+(?=["`])/g
    )) {
      const path = literal.replace(/\/$/, "");
      if (
        !documented.some((item) => item === path || item.startsWith(path + "/"))
      )
        missing.add(path);
    }
    for (const [, index, segment] of source.matchAll(
      /parts\[(\d+)\] === "(\w[\w-]*)"/g
    )) {
      if (
        basename(file) === "homelab.ts" &&
        (segment === "adguard" || segment === "pihole")
      )
        continue; // Values of {service}
      if (
        !documented.some(
          (path) => path.split("/")[Number(index) + 1] === segment
        )
      )
        missing.add(file + " /" + segment);
    }
  }
  expect([...missing]).toEqual([]);
});

it("describes mounted methods and their HTTP success variants", () => {
  for (const [path, methods] of Object.entries({
    "/v1/runtime": ["get"],
    "/v1/settings/sources": ["get", "put"],
    "/v1/settings/integrations": ["get", "put"],
    "/v1/skills/{name}/content": ["get", "put"],
    "/v1/subagents/profiles": ["get", "post"],
    "/v1/personal/quark-autosave/tasks": ["get", "post"],
    "/v1/downloads": ["get", "post"],
    "/v1/mcp-approvals/{id}/resolve": ["post"],
    "/v1/plugins/builtin/{id}": ["patch"],
  }))
    expect(Object.keys(paths[path] ?? {}), path).toEqual(
      expect.arrayContaining(methods)
    );
  expect(paths["/v1/session/{id}/fork"]?.post?.responses).toHaveProperty("201");
  expect(
    paths["/v1/push/devices/{registrationId}"]?.delete?.responses
  ).toHaveProperty("202");
  for (const path of [
    "/v1/session/{id}/log",
    "/v1/subagents/{runId}/log",
    "/v1/capabilities/runs/{runId}/log",
  ]) {
    expect(paths[path]?.get?.responses).toMatchObject({
      200: { content: { "application/json": {}, "text/event-stream": {} } },
    });
  }
  for (const method of ["get", "put"])
    expect(
      paths["/v1/notifications/settings"]?.[method]?.responses
    ).toMatchObject({
      200: {
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/NotificationSettingsResponse",
            },
          },
        },
      },
    });
  expect(schemas.NotificationSettingsResponse?.properties).toHaveProperty(
    "settings"
  );
  expect(schemas.Health?.properties).toHaveProperty("im");
  expect(schemas.PushOutboxStatus?.properties).toHaveProperty("quotaResetsAt");
  expect(schemas.OAuthPairingCode?.properties).toMatchObject({
    issuer: {},
    resource: {},
  });
  expect(schemas.Skill?.properties).toHaveProperty("editable");
});
