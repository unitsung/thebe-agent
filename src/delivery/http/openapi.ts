import { administrationOperations } from "./openapi/operations/administration.ts";
import { resourcesOperations } from "./openapi/operations/resources.ts";
import { communicationsOperations } from "./openapi/operations/communications.ts";
import { capabilitiesOperations } from "./openapi/operations/capabilities.ts";
import { tasksOperations } from "./openapi/operations/tasks.ts";
import { sessionsOperations } from "./openapi/operations/sessions.ts";
import { sessionsSchemas } from "./openapi/schemas/sessions.ts";
import { notificationsSchemas } from "./openapi/schemas/notifications.ts";
import { messagingSchemas } from "./openapi/schemas/messaging.ts";
import { usageSchemas } from "./openapi/schemas/usage.ts";
import { activitySchemas } from "./openapi/schemas/activity.ts";
import { workersSchemas } from "./openapi/schemas/workers.ts";
import { extensionsSchemas } from "./openapi/schemas/extensions.ts";
import { settingsSchemas } from "./openapi/schemas/settings.ts";
import { storageSchemas } from "./openapi/schemas/storage.ts";
import { schedulesSchemas } from "./openapi/schemas/schedules.ts";
import { ticketsSchemas } from "./openapi/schemas/tickets.ts";

export { swaggerUiHtml, swaggerUiAsset } from "./openapi/swagger.ts";

/**
 * The HTTP contract is kept next to the router and exposed at runtime so
 * clients can discover the exact API served by this build.  Keeping this as
 * data (rather than a second hand-written HTML document) also makes it cheap
 * to add an operation and have it show up in Swagger UI immediately.
 */
export type OpenApiDocument = {
  openapi: "3.0.3";
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string }>;
  security: Array<Record<string, string[]>>;
  tags: Array<{ name: string; description: string }>;
  paths: Record<string, Record<string, Record<string, unknown>>>;
  components: {
    securitySchemes: Record<string, Record<string, unknown>>;
    schemas: Record<string, Record<string, unknown>>;
  };
};

const operations = [
  ...administrationOperations,
  ...resourcesOperations,
  ...communicationsOperations,
  ...capabilitiesOperations,
  ...tasksOperations,
  ...sessionsOperations,
];

const jsonSchema = { type: "object", additionalProperties: true };
function schemaRef(name?: string): Record<string, unknown> {
  return name ? { $ref: `#/components/schemas/${name}` } : jsonSchema;
}

export function createOpenApiDocument(version: string): OpenApiDocument {
  const paths: OpenApiDocument["paths"] = {};
  for (const operation of operations) {
    const path = (paths[operation.path] ??= {});
    const successStatus = String(operation.response ?? 200);
    const responses: Record<string, unknown> = {
      [successStatus]: {
        description:
          operation.response === 501
            ? "Feature is not available"
            : "Successful response",
        content: {
          ...(operation.streamResponse
            ? { "text/event-stream": { schema: { type: "string" } } }
            : {}),
          [operation.responseContentType ?? "application/json"]: {
            schema:
              operation.responseContentType === "application/octet-stream"
                ? { type: "string", format: "binary" }
                : operation.responseContentType === "text/event-stream"
                  ? { type: "string" }
                  : operation.alternateResponseSchema
                    ? {
                        anyOf: [
                          schemaRef(operation.responseSchema),
                          schemaRef(operation.alternateResponseSchema),
                        ],
                      }
                    : schemaRef(operation.responseSchema),
          },
        },
      },
      "400": { description: "Invalid request" },
      "401": { description: "Missing or invalid token" },
      "404": { description: "Resource not found" },
      "409": { description: "Session is busy" },
      "503": { description: "Service unavailable or quiesced" },
    };
    for (const extra of operation.extraStatuses ?? []) {
      responses[String(extra.status)] = {
        description: extra.description,
        ...(extra.schema
          ? {
              content: {
                "application/json": { schema: schemaRef(extra.schema) },
              },
            }
          : {}),
      };
    }
    path[operation.method] = {
      summary: operation.summary,
      operationId: `${operation.method}_${operation.path.replaceAll(/[{}/]/g, "_").replaceAll(/_+/g, "_")}`,
      tags: [operation.tag],
      parameters: operation.parameters,
      requestBody: operation.requestBody
        ? {
            ...operation.requestBody,
            content: {
              "application/json": {
                schema: schemaRef(operation.requestSchema),
              },
            },
          }
        : undefined,
      responses,
    };
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "Thebe Agent HTTP API",
      version,
      description:
        "Thebe Agent session, prompt, runtime, provider, and MCP API. The JSON document is generated by the running server.",
    },
    servers: [{ url: "/" }],
    // Token auth is optional in development and required in production; the
    // empty requirement keeps both deployment modes accurately documented.
    security: [{}, { ThebeToken: [] }, { ThebeBearer: [] }],
    tags: [
      { name: "system", description: "Health and lifecycle controls" },
      { name: "session", description: "Session lifecycle and metadata" },
      { name: "messages", description: "Runtime transcript messages" },
      { name: "events", description: "Normalized events and SSE logs" },
      { name: "prompt", description: "Prompt execution and approvals" },
      { name: "models", description: "Model selection" },
      {
        name: "providers",
        description: "Provider discovery and authentication",
      },
      {
        name: "capabilities",
        description: "Homelab capability discovery and Agent-mediated invoke",
      },
      {
        name: "metrics",
        description:
          "Read-only summary computed from existing records; nothing is collected or sent anywhere",
      },
      {
        name: "audit",
        description:
          "Read-only redacted audit records; raw parameters are never returned",
      },
      {
        name: "workers",
        description: "Subagent runs presented as Workers; no parent transcript",
      },
      {
        name: "permissions",
        description:
          "Runtime pending tool permissions. Distinct from Activity diagnose-restart Approvals.",
      },
      {
        name: "skills",
        description:
          "Skill import/list/get/enable; existing skill files are never overwritten",
      },
      {
        name: "extensions",
        description: "Product MCP inventory; raw /mcp remains for integrations",
      },
      {
        name: "resources",
        description: "Enabled Agent resources/context, not a Resource database",
      },
      {
        name: "artifacts",
        description: "Bounded, redacted product results owned by Core",
      },
      {
        name: "settings",
        description: "Runtime behavior settings consumed by clients",
      },
      {
        name: "diagnosis",
        description:
          "Product-facing read-only diagnosis; clients do not call raw MCP tools",
      },
      {
        name: "action",
        description:
          "Approved write actions (container_restart, container_start) with deterministic verification receipts",
      },
      {
        name: "activity",
        description:
          "Typed Approval, Receipt, Diagnosis, Goal, Capability Run, Worker, and Background Task items; lifecycle remains owned by each source object",
      },
      {
        name: "ticket",
        description:
          "Tickets: durable authorised units of work. The Ticket carries identity and mandate; the Goal behind it keeps progress, reports, Attention and pending permissions.",
      },
      {
        name: "main-session",
        description:
          "The one durable person-facing Session. It can inspect and control Tickets but has no shell, file or edit tools.",
      },
      {
        name: "goal",
        description:
          "Durable ProductGoal attached to one parent session. Identity is thebeSessionId (id === sessionId). Runtime pausing collapses to running. Read and control it through the Ticket that carries it.",
      },
      {
        name: "compatibility",
        description: "Legacy compatibility endpoints",
      },
      { name: "mcp", description: "MCP JSON-RPC" },
    ],
    paths,
    components: {
      securitySchemes: {
        ThebeToken: { type: "apiKey", in: "header", name: "X-Thebe-Token" },
        ThebeBearer: { type: "http", scheme: "bearer" },
      },
      schemas: {
        ...sessionsSchemas(),
        ...notificationsSchemas(),
        ...messagingSchemas(),
        ...usageSchemas(),
        ...activitySchemas(),
        ...workersSchemas(),
        ...extensionsSchemas(),
        ...settingsSchemas(),
        ...storageSchemas(),
        ...schedulesSchemas(),
        ...ticketsSchemas(),
      },
    },
  };
}
