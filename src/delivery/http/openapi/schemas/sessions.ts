import { diagnosticServices } from "../../../../agent/conversation/prompt-context.ts";

export function sessionsSchemas() {
  return {
    Error: {
      type: "object",
      properties: {
        ok: { type: "boolean" },
        error: { type: "string" },
        code: { type: "string" },
      },
    },
    Ok: {
      type: "object",
      properties: { ok: { type: "boolean" } },
    },
    Health: {
      type: "object",
      required: ["ok", "version", "runtimeId", "capabilities"],
      properties: {
        im: {
          type: "object",
          required: ["channels", "pending"],
          properties: {
            channels: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  platform: { type: "string" },
                  state: { type: "string" },
                },
              },
            },
            pending: { type: "integer" },
          },
        },
        ok: { type: "boolean" },
        version: { type: "string" },
        runtimeId: {
          type: "string",
          nullable: true,
          description: "Active AgentRuntime id, such as pi-coding-agent.",
        },
        capabilities: {
          type: "array",
          items: { type: "string" },
        },
        sources: {
          type: "array",
          items: { $ref: "#/components/schemas/SourceHealth" },
        },
        push: { $ref: "#/components/schemas/PushOutboxStatus" },
      },
    },
    MainSession: {
      type: "object",
      required: ["id", "initialized"],
      properties: {
        id: {
          type: "string",
          enum: ["thebe-main"],
          description:
            "The stable id of the one main Session owned by this Core.",
        },
        chatTurns: {
          type: "boolean",
          description: "Core supports guarded chat turn controls.",
        },
        initialized: {
          type: "boolean",
          description:
            "False until a person sends the main Session its first message.",
        },
        session: {
          type: "object",
          additionalProperties: true,
          description:
            "Session metadata and current run state when initialized.",
        },
      },
    },
    PromptContext: {
      type: "object",
      description:
        "A selected download, a consented device probe, or both for the same service. Only available for prompt mode.",
      minProperties: 1,
      additionalProperties: false,
      properties: {
        diagnostics: {
          type: "object",
          additionalProperties: false,
          required: ["service", "networkMode", "reachability"],
          properties: {
            service: { type: "string", enum: diagnosticServices },
            networkMode: {
              type: "string",
              enum: ["local", "remote", "remoteUsingLocal"],
            },
            reachability: {
              type: "string",
              enum: ["reachable", "unreachable", "unknown"],
            },
            rttMs: { type: "integer", minimum: 0, maximum: 3000 },
            httpStatus: { type: "integer", minimum: 100, maximum: 599 },
            connectionError: {
              type: "integer",
              enum: [-1001, -1003, -1004, -1005, -1006, -1009, -1200, -1202],
            },
            playerError: {
              type: "integer",
              minimum: -100,
              maximum: -1,
              description:
                "Recent libmpv failure for this Emby or Jellyfin service only.",
            },
          },
          oneOf: [
            {
              properties: { reachability: { enum: ["reachable"] } },
              required: ["httpStatus", "rttMs"],
              not: { required: ["connectionError"] },
            },
            {
              properties: {
                reachability: { enum: ["unreachable"] },
                connectionError: {
                  enum: [-1003, -1004, -1005, -1006, -1200, -1202],
                },
              },
              required: ["connectionError"],
              not: {
                anyOf: [{ required: ["httpStatus"] }, { required: ["rttMs"] }],
              },
            },
            {
              properties: {
                reachability: { enum: ["unknown"] },
                connectionError: { enum: [-1001, -1009] },
              },
              not: {
                anyOf: [{ required: ["httpStatus"] }, { required: ["rttMs"] }],
              },
            },
          ],
        },
        download: {
          type: "object",
          additionalProperties: false,
          required: ["instanceId", "connectionRevision", "engine", "nativeId"],
          properties: {
            instanceId: { type: "string", maxLength: 128 },
            connectionRevision: { type: "string", maxLength: 128 },
            engine: { type: "string", enum: ["qbittorrent", "aria2"] },
            nativeId: {
              type: "string",
              description:
                "Hex torrent hash (40 or 64 digits) or aria2 gid (16).",
            },
            errorCode: {
              type: "string",
              description:
                "no_progress, error, missing_files for qBittorrent, or a 1–3 digit aria2 code.",
            },
          },
        },
      },
    },
    SessionPromptRequest: {
      type: "object",
      properties: {
        context: { $ref: "#/components/schemas/PromptContext" },
        text: { type: "string" },
        mode: { type: "string", enum: ["prompt", "steer", "followUp"] },
        files: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
      },
    },
    MainSessionPromptRequest: {
      type: "object",
      description:
        "The main Session accepts the same text, file attachments and prompt modes as a normal Session; its id cannot be overridden. Model and thinking selections are applied before the prompt.",
      properties: {
        context: { $ref: "#/components/schemas/PromptContext" },
        text: { type: "string" },
        mode: {
          type: "string",
          enum: ["prompt", "steer", "followUp"],
        },
        files: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
        model: {
          type: "object",
          required: ["providerId", "modelId"],
          properties: {
            providerId: { type: "string" },
            modelId: { type: "string" },
          },
        },
        thinking: {
          type: "string",
          enum: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
        },
      },
    },
    MainSessionPromptResponse: {
      type: "object",
      required: ["text", "tools", "thebeSessionId"],
      properties: {
        text: { type: "string" },
        tools: { type: "array", items: { type: "string" } },
        thebeSessionId: {
          type: "string",
          enum: ["thebe-main"],
        },
      },
    },
    SourceHealth: {
      type: "object",
      required: ["id", "scope", "state", "consecutiveFailures"],
      properties: {
        id: { type: "string" },
        scope: { type: "string" },
        state: {
          type: "string",
          enum: ["starting", "healthy", "failing"],
        },
        consecutiveFailures: { type: "integer", minimum: 0 },
        lastAttemptAt: { type: "string", format: "date-time" },
        lastSuccessAt: { type: "string", format: "date-time" },
        lastFailureAt: { type: "string", format: "date-time" },
        lastError: { type: "string" },
      },
    },
  };
}
