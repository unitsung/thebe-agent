import { PERMISSION_MODES } from "../../../../agent/runtime/interface.ts";
import {
  AGENT_AVATARS,
  MAX_DISPLAY_NAME,
  RESPONSE_LANGUAGES,
} from "../../../../agent/settings/identity.ts";

export function settingsSchemas() {
  return {
    PermissionModeSettings: {
      type: "object",
      required: ["mode"],
      properties: {
        mode: {
          type: "string",
          enum: [...PERMISSION_MODES],
        },
      },
    },
    FullAccessSupport: {
      type: "object",
      required: ["allowed"],
      properties: {
        allowed: {
          type: "boolean",
          description:
            "Always true. bypassPermissions is selectable; the TUI and graphical clients confirm before turning it on. THEBE_FULL_ACCESS is ignored.",
        },
      },
    },
    AgentIdentity: {
      type: "object",
      additionalProperties: false,
      required: ["displayName", "avatar", "responseLanguage"],
      properties: {
        displayName: {
          type: "string",
          minLength: 1,
          maxLength: MAX_DISPLAY_NAME,
          description:
            "Display only. Use letters, numbers, spaces, simple punctuation or emoji. No credentials.",
        },
        avatar: { type: "string", enum: [...AGENT_AVATARS] },
        responseLanguage: {
          type: "string",
          enum: [...RESPONSE_LANGUAGES],
          description:
            "Preferred language for interactive chat from the next turn. Auto adds no preference.",
        },
      },
    },
    AgentSettings: {
      type: "object",
      required: [
        "autoCompact",
        "autoSummary",
        "autoSummaryDelayMs",
        "permissionMode",
        "maxSubagentConcurrency",
        "maxSubagentsPerParent",
        "instructions",
        "identity",
        "sandboxEnabled",
        "sandboxAllowedDomains",
        "sandboxDeniedDomains",
        "sources",
        "persistence",
        "mutable",
      ],
      properties: {
        autoCompact: { type: "boolean" },
        autoSummary: { type: "boolean" },
        autoSummaryDelayMs: {
          type: "integer",
          minimum: 60000,
          maximum: 900000,
        },
        permissionMode: {
          type: "string",
          enum: [...PERMISSION_MODES],
        },
        maxSubagentConcurrency: {
          type: "integer",
          minimum: 1,
          maximum: 16,
        },
        maxSubagentsPerParent: { type: "integer", minimum: 1, maximum: 16 },
        workspacePath: { type: "string" },
        outputDirectory: { type: "string" },
        identity: { $ref: "#/components/schemas/AgentIdentity" },
        instructions: {
          type: "string",
          maxLength: 4096,
          description:
            "The owner's standing instructions, added to the system prompt of sessions opened after the change. At most 4096 UTF-8 bytes; empty when none.",
        },
        sandboxEnabled: {
          type: "boolean",
          description:
            "Pi runtime preference for its host OS sandbox. False inside a container, when THEBE_SANDBOX=off, or when turned off here.",
        },
        sandboxAllowedDomains: {
          type: "array",
          items: { type: "string" },
          description:
            "Hosts remembered from an allow. Empty until the user allows one. A new host still asks.",
        },
        sandboxDeniedDomains: {
          type: "array",
          items: { type: "string" },
          description:
            "Hosts remembered from a denial. Checked before the user is asked.",
        },
        sources: {
          type: "object",
          required: [
            "autoCompact",
            "autoSummary",
            "autoSummaryDelayMs",
            "permissionMode",
            "maxSubagentConcurrency",
            "maxSubagentsPerParent",
            "workspacePath",
            "outputDirectory",
            "instructions",
            "identity",
            "sandboxEnabled",
          ],
          properties: {
            autoCompact: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            autoSummary: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            autoSummaryDelayMs: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            permissionMode: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            maxSubagentConcurrency: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            maxSubagentsPerParent: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            workspacePath: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            outputDirectory: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            instructions: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
            identity: { type: "string", enum: ["configured", "default"] },
            sandboxEnabled: {
              type: "string",
              enum: ["configured", "default", "environment", "derived"],
            },
          },
        },
        persistence: {
          type: "object",
          required: ["enabled"],
          properties: {
            enabled: { type: "boolean" },
          },
        },
        mutable: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "autoCompact",
              "autoSummary",
              "autoSummaryDelayMs",
              "instructions",
              "identity",
              "sandboxEnabled",
              "sandboxAllowedDomains",
              "sandboxDeniedDomains",
            ],
          },
        },
      },
    },
    MemoryStore: {
      type: "object",
      required: ["entries", "usedBytes", "limitBytes"],
      properties: {
        entries: { type: "array", items: { type: "string" } },
        revision: { type: "string", pattern: "^[0-9a-f]{64}$" },
        sources: {
          type: "array",
          description: "Origin of each entry in order",
          items: { type: "string", enum: ["owner", "tool", "unknown"] },
        },
        usedBytes: { type: "integer" },
        limitBytes: { type: "integer" },
      },
    },
    MemoryView: {
      type: "object",
      required: ["user", "notes"],
      properties: {
        user: { $ref: "#/components/schemas/MemoryStore" },
        notes: { $ref: "#/components/schemas/MemoryStore" },
      },
    },
    MemoryState: {
      type: "object",
      required: ["enabled", "memory"],
      properties: {
        enabled: { type: "boolean" },
        memory: { $ref: "#/components/schemas/MemoryView" },
      },
    },
    MemoryOperations: {
      type: "object",
      required: ["target", "operations"],
      additionalProperties: false,
      properties: {
        target: { type: "string", enum: ["user", "notes"] },
        ifRevision: {
          type: "string",
          pattern: "^[0-9a-f]{64}$",
          description:
            "Apply only if this store still has the supplied revision.",
        },
        operations: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            required: ["action"],
            properties: {
              action: { type: "string", enum: ["add", "patch", "remove"] },
              content: { type: "string" },
              old_text: { type: "string" },
            },
          },
        },
      },
    },
    MemoryEditResult: {
      type: "object",
      required: ["ok", "memory"],
      properties: {
        ok: { type: "boolean" },
        memory: { $ref: "#/components/schemas/MemoryView" },
      },
    },
    AgentSettingsPatch: {
      type: "object",
      minProperties: 1,
      additionalProperties: false,
      properties: {
        autoCompact: { type: "boolean" },
        autoSummary: { type: "boolean" },
        autoSummaryDelayMs: {
          type: "number",
          description: "Milliseconds; values are clamped to 60000..900000.",
        },
        instructions: {
          type: "string",
          maxLength: 4096,
          description:
            "At most 4096 UTF-8 bytes (400 over the limit). Empty clears them. Applies to sessions opened afterwards.",
        },
        identity: { $ref: "#/components/schemas/AgentIdentity" },
        sandboxEnabled: { type: "boolean" },
        sandboxAllowedDomains: { type: "array", items: { type: "string" } },
        sandboxDeniedDomains: { type: "array", items: { type: "string" } },
      },
    },
  };
}
