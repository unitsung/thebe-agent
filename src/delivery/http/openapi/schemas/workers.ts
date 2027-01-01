export function workersSchemas() {
  return {
    ProductWorker: {
      type: "object",
      required: ["runId", "parentSessionId", "profileName", "task", "status"],
      properties: {
        runId: { type: "string" },
        parentSessionId: { type: "string" },
        profileName: { type: "string" },
        task: { type: "string" },
        status: {
          type: "string",
          enum: [
            "queued",
            "running",
            "completed",
            "failed",
            "cancelled",
            "interrupted",
          ],
        },
        turns: { type: "integer" },
        maxTurns: { type: "integer" },
        createdAt: { type: "string" },
        startedAt: { type: "string" },
        finishedAt: { type: "string" },
        artifactId: { type: "string" },
        responseText: { type: "string" },
        activity: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
        result: { type: "string" },
        error: { type: "string" },
      },
    },
    ProductBackgroundTask: {
      type: "object",
      required: ["id", "sessionId", "status", "updatedAt"],
      properties: {
        id: { type: "string" },
        sessionId: { type: "string" },
        provider: { type: "string" },
        kind: { type: "string" },
        name: { type: "string" },
        pid: { type: "integer" },
        port: { type: "integer" },
        status: { type: "string", enum: ["running", "stopped", "failed"] },
        startedAt: { type: "string" },
        finishedAt: { type: "string" },
        updatedAt: { type: "string" },
        error: { type: "string" },
        artifactId: { type: "string" },
        resource: {
          $ref: "#/components/schemas/ProductBackgroundTaskResource",
        },
      },
    },
    ProductBackgroundTaskResource: {
      type: "object",
      required: ["kind", "provider", "id"],
      properties: {
        kind: { type: "string" },
        provider: { type: "string" },
        id: { type: "string" },
      },
    },
    ProductSubagentProfile: {
      type: "object",
      required: ["name", "description", "scope"],
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        scope: { type: "string", enum: ["project", "global", "builtin"] },
        tools: { type: "array", items: { type: "string" } },
        maxTurns: { type: "integer" },
        maxTokens: { type: "integer", minimum: 1 },
        model: { $ref: "#/components/schemas/ExpertModel" },
        readOnly: { type: "boolean" },
      },
    },
    ExpertModel: {
      type: "object",
      required: ["providerId", "modelId"],
      properties: {
        providerId: { type: "string" },
        modelId: { type: "string" },
      },
    },
    ExpertProfileDetail: {
      allOf: [
        { $ref: "#/components/schemas/ProductSubagentProfile" },
        {
          type: "object",
          required: ["systemPrompt"],
          properties: { systemPrompt: { type: "string" } },
        },
      ],
    },
    SaveExpertProfile: {
      type: "object",
      required: ["name", "systemPrompt"],
      properties: {
        name: { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{0,63}$" },
        description: { type: "string" },
        systemPrompt: { type: "string", minLength: 1 },
        tools: { type: "array", items: { type: "string" } },
        model: { $ref: "#/components/schemas/ExpertModel" },
        allowWrites: { type: "boolean", default: false },
        createOnly: { type: "boolean", default: false },
        maxTurns: { type: "integer", minimum: 1 },
        maxTokens: {
          type: "integer",
          minimum: 1,
          description:
            "Input, output and cache write tokens. Checked at each completed turn. A single turn can exceed the limit.",
        },
      },
    },
    SubagentProfileList: {
      type: "object",
      required: ["profiles"],
      properties: {
        expertSettings: { type: "integer", enum: [1] },
        profiles: {
          type: "array",
          items: { $ref: "#/components/schemas/ProductSubagentProfile" },
        },
      },
    },
    WorkerList: {
      type: "object",
      required: ["subagents"],
      properties: {
        subagents: {
          type: "array",
          items: { $ref: "#/components/schemas/ProductWorker" },
        },
      },
    },
    WorkerLog: {
      type: "object",
      required: ["activity"],
      properties: {
        activity: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
      },
    },
    SpawnWorkerRequest: {
      type: "object",
      required: ["profileName", "parentSessionId"],
      properties: {
        profileName: { type: "string" },
        task: { type: "string" },
        taskPrompt: { type: "string" },
        parentSessionId: { type: "string" },
      },
    },
    DeviceRegistration: {
      type: "object",
      required: [
        "registrationId",
        "platform",
        "categories",
        "registeredAt",
        "updatedAt",
      ],
      properties: {
        registrationId: { type: "string" },
        platform: { type: "string", enum: ["ios"] },
        deviceId: { type: "string" },
        relayDeviceId: { type: "string" },
        categories: { type: "array", items: { type: "string" } },
        registeredAt: { type: "string", format: "date-time" },
        updatedAt: { type: "string", format: "date-time" },
      },
    },
    DeviceRegistrationList: {
      type: "object",
      required: ["devices"],
      properties: {
        devices: {
          type: "array",
          items: { $ref: "#/components/schemas/DeviceRegistration" },
        },
      },
    },
    DeviceRegistrationRequest: {
      type: "object",
      required: ["token", "platform"],
      properties: {
        token: { type: "string", maxLength: 512, writeOnly: true },
        platform: { type: "string", enum: ["ios"] },
        deviceId: { type: "string" },
        categories: {
          type: "array",
          maxItems: 16,
          items: { type: "string", minLength: 1, maxLength: 64 },
        },
      },
    },
    PendingPermission: {
      type: "object",
      required: [
        "id",
        "sessionId",
        "toolName",
        "title",
        "requestedAt",
        "rememberScopes",
      ],
      properties: {
        id: { type: "string" },
        sessionId: { type: "string" },
        toolName: { type: "string" },
        title: { type: "string" },
        reason: { type: "string" },
        input: { description: "Redacted tool arguments", nullable: true },
        argsSummary: { type: "string" },
        requestedAt: { type: "string" },
        rememberScopes: {
          type: "array",
          items: {
            type: "string",
            enum: ["request", "tool", "conversation"],
          },
        },
        risk: { type: "string", enum: ["high", "standard"] },
      },
    },
    PendingPermissionList: {
      type: "object",
      required: ["permissions"],
      properties: {
        permissions: {
          type: "array",
          items: { $ref: "#/components/schemas/PendingPermission" },
        },
      },
    },
    WritePlanSelection: {
      type: "object",
      additionalProperties: false,
      required: ["digest", "selected"],
      properties: {
        digest: { type: "string" },
        selected: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 20,
          uniqueItems: true,
        },
      },
    },
    WritePlanDecision: {
      type: "object",
      additionalProperties: false,
      required: ["digest", "response"],
      properties: {
        digest: { type: "string" },
        response: { type: "string", enum: ["allow", "deny"] },
      },
    },
    WritePlanList: {
      type: "object",
      required: ["plans"],
      properties: {
        plans: {
          type: "array",
          items: { $ref: "#/components/schemas/WritePlan" },
        },
      },
    },
    WritePlan: {
      type: "object",
      required: [
        "id",
        "sessionId",
        "callerId",
        "digest",
        "revision",
        "createdAt",
        "expiresAt",
        "status",
        "steps",
      ],
      properties: {
        id: { type: "string" },
        sessionId: { type: "string" },
        callerId: { type: "string" },
        digest: { type: "string" },
        revision: { type: "integer" },
        createdAt: { type: "integer", format: "int64" },
        expiresAt: { type: "integer", format: "int64" },
        status: {
          type: "string",
          enum: [
            "pending",
            "refreshing",
            "executing",
            "succeeded",
            "partial",
            "failed",
            "unknown",
            "denied",
            "expired",
          ],
        },
        steps: {
          type: "array",
          items: {
            type: "object",
            required: [
              "id",
              "selected",
              "action",
              "target",
              "status",
              "dependsOn",
              "impact",
              "irreversible",
            ],
            properties: {
              id: { type: "string" },
              selected: { type: "boolean" },
              action: {
                type: "string",
                enum: ["download_pause", "download_resume", "download_delete"],
              },
              target: {
                type: "object",
                required: ["name", "instanceId", "engine", "ref", "phase"],
                properties: {
                  name: { type: "string" },
                  instanceId: { type: "string" },
                  engine: { type: "string" },
                  ref: { type: "string" },
                  phase: { type: "string" },
                },
              },
              dependsOn: { type: "array", items: { type: "string" } },
              impact: { type: "string" },
              irreversible: { type: "boolean" },
              status: { type: "string" },
              reason: { type: "string" },
              receipt: {
                type: "object",
                required: ["verified", "idempotencyKey", "at"],
                properties: {
                  verified: { type: "boolean" },
                  idempotencyKey: { type: "string" },
                  at: { type: "integer", format: "int64" },
                  present: { type: "boolean" },
                  phase: { type: "string" },
                  badges: { type: "array", items: { type: "string" } },
                },
              },
            },
          },
        },
      },
    },
    PermissionResolution: {
      type: "object",
      required: ["response"],
      properties: {
        response: { type: "string", enum: ["allow", "deny"] },
        remember: { type: "boolean" },
        rememberScope: {
          type: "string",
          enum: ["request", "tool", "conversation"],
        },
      },
    },
  };
}
