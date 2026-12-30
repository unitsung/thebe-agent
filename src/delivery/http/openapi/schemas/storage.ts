export function storageSchemas() {
  return {
    StorageBackend: {
      type: "object",
      required: ["id", "type"],
      properties: {
        id: { type: "string" },
        type: { type: "string", enum: ["openlist", "local", "webdav"] },
        baseUrl: { type: "string" },
        url: { type: "string" },
        roots: { type: "array", items: { type: "string" } },
        username: { type: "string" },
        hasToken: { type: "boolean" },
        hasPassword: { type: "boolean" },
      },
    },
    ServiceInstance: {
      type: "object",
      required: [
        "instanceId",
        "connectionRevision",
        "displayName",
        "serviceType",
        "machine",
        "source",
        "status",
        "checkedAt",
        "capabilities",
      ],
      properties: {
        instanceId: {
          type: "string",
          description: "Stable identifier scoped to this Core installation.",
        },
        connectionRevision: {
          type: "string",
          description:
            "Opaque equality token for the current connection and credentials.",
        },
        displayName: { type: "string" },
        serviceType: {
          type: "string",
          description:
            "Provider type such as qbittorrent, aria2, emby, webdav, mcp or openapi.",
        },
        machine: { type: "string", nullable: true },
        source: { type: "string", enum: ["config", "env", "unknown"] },
        status: {
          type: "string",
          enum: [
            "unknown",
            "online",
            "offline",
            "unauthorized",
            "error",
            "disabled",
          ],
        },
        checkedAt: { type: "string", format: "date-time", nullable: true },
        promptContexts: {
          type: "array",
          items: { type: "string", enum: ["download"] },
        },
        capabilities: {
          type: "array",
          items: { type: "string" },
          description:
            "Supported Agent capabilities. Permission checks still apply.",
        },
      },
    },
    ServiceInstanceList: {
      type: "object",
      required: ["instances"],
      properties: {
        instances: {
          type: "array",
          items: { $ref: "#/components/schemas/ServiceInstance" },
        },
      },
    },
    MachineService: {
      type: "object",
      required: [
        "id",
        "integrationId",
        "kind",
        "source",
        "via",
        "restartRequired",
        "machine",
        "canCheck",
        "check",
      ],
      properties: {
        id: { type: "string" },
        integrationId: { type: "string" },
        kind: {
          type: "string",
          enum: ["containers", "mcp", "openapi", "storage"],
        },
        source: { type: "string", enum: ["env", "config", "unknown"] },
        via: { type: "string" },
        restartRequired: { type: "boolean" },
        machine: { type: "string", nullable: true },
        canCheck: { type: "boolean" },
        disabled: { type: "boolean" },
        check: {
          type: "object",
          nullable: true,
          required: ["status", "checkedAt"],
          properties: {
            status: {
              type: "string",
              enum: ["online", "unauthorized", "offline", "error", "no_schema"],
            },
            checkedAt: { type: "string", format: "date-time" },
            durationMs: { type: "integer", minimum: 0 },
            capabilityCount: {
              type: "integer",
              minimum: 0,
              description:
                "All available MCP tools. The capability preview is limited to 40.",
            },
            capabilities: { type: "array", items: { type: "string" } },
            containers: {
              type: "array",
              items: {
                type: "object",
                required: ["id", "name", "state"],
                properties: {
                  id: { type: "string" },
                  name: { type: "string" },
                  state: { type: "string" },
                  health: { type: "string" },
                },
              },
            },
            entryCount: { type: "number" },
            operationCount: { type: "number" },
          },
        },
      },
    },
    MachineServiceList: {
      type: "object",
      required: ["services"],
      properties: {
        services: {
          type: "array",
          items: { $ref: "#/components/schemas/MachineService" },
        },
      },
    },
    MachineServiceAssignment: {
      type: "object",
      required: ["machine"],
      properties: { machine: { type: "string", maxLength: 80 } },
    },
    MachineServiceCheck: {
      type: "object",
      required: ["service"],
      properties: {
        service: { $ref: "#/components/schemas/MachineService" },
      },
    },
    StorageSettings: {
      type: "object",
      required: ["path", "source", "backends", "issues"],
      properties: {
        path: { type: "string" },
        source: {
          type: "string",
          enum: ["config", "env", "none"],
        },
        default: { type: "string" },
        backends: {
          type: "array",
          items: { $ref: "#/components/schemas/StorageBackend" },
        },
        issues: { type: "array", items: { type: "string" } },
        revision: {
          type: "string",
          description: "Opaque revision for conditional writes.",
        },
      },
    },
    StorageSettingsWrite: {
      type: "object",
      required: ["backends"],
      additionalProperties: false,
      properties: {
        revision: {
          type: "string",
          description:
            "Optional revision returned by GET. A stale revision yields 409.",
        },
        default: {
          type: "string",
          nullable: true,
          description:
            "Backend id; null picks the first. Omit to keep the current default.",
        },
        backends: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "type"],
            additionalProperties: true,
            properties: {
              id: { type: "string" },
              type: {
                type: "string",
                enum: ["openlist", "local", "webdav"],
              },
              baseUrl: { type: "string" },
              url: { type: "string" },
              roots: { type: "array", items: { type: "string" } },
              username: { type: "string" },
              token: {
                type: "string",
                description:
                  "Omit to keep the stored token for the same id and type.",
              },
              password: {
                type: "string",
                description:
                  "Omit to keep the stored password for the same id and type.",
              },
            },
          },
        },
      },
    },
    StorageTestRequest: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "Omit to test every backend." },
      },
    },
    StorageTestResult: {
      type: "object",
      required: ["ok", "results"],
      properties: {
        ok: { type: "boolean" },
        issues: { type: "array", items: { type: "string" } },
        results: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "type", "ok"],
            properties: {
              id: { type: "string" },
              type: { type: "string" },
              ok: { type: "boolean" },
              total: { type: "integer" },
              entries: { type: "array", items: { type: "string" } },
              error: { type: "string" },
            },
          },
        },
      },
    },
  };
}
