import { z } from "zod";
import { pushHistoryExport } from "../../routes/system/push-history-export.ts";
import { notificationHistoryExport } from "../../routes/settings/notification-history-export.ts";
import {
  notificationPreview,
  notificationTestReceipt,
} from "../../routes/settings/notifications.ts";

export function notificationsSchemas() {
  return {
    PushHistoryExport: z.toJSONSchema(pushHistoryExport, {
      target: "openapi-3.0",
    }),
    PushIdentity: {
      type: "object",
      required: ["ok", "available", "publicKey", "relayUrl"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        publicKey: { type: "string", nullable: true },
        relayUrl: { type: "string", nullable: true },
        pairingRequired: { type: "boolean", enum: [true] },
        invitationsAvailable: { type: "boolean", enum: [true] },
        testPushAvailable: { type: "boolean", enum: [true] },
        ticketAlertsAvailable: { type: "boolean", enum: [true] },
        coreRevocationAvailable: { type: "boolean", enum: [true] },
        relayStatus: {
          type: "string",
          enum: ["extended", "approval_only", "unknown"],
        },
      },
    },
    PushPairingChallenge: {
      type: "object",
      required: ["challenge"],
      properties: {
        challenge: {
          type: "string",
          pattern: "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
          description:
            "32 challenge bytes encoded as canonical unpadded base64url",
        },
        invitationId: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
        fingerprint: { type: "string", pattern: "^[a-f0-9]{64}$" },
      },
    },
    PushPairingProof: {
      type: "object",
      required: ["publicKey", "signature"],
      properties: {
        publicKey: { type: "string" },
        signature: { type: "string" },
      },
    },
    PushOutboxStatus: {
      type: "object",
      required: ["pending", "consecutiveFailures", "dropped"],
      properties: {
        quotaResetsAt: { type: "string", format: "date-time" },
        storage: {
          type: "object",
          required: ["state", "unsavedChanges"],
          properties: {
            state: {
              type: "string",
              enum: ["saved", "memory_only", "write_error", "read_error"],
            },
            reason: {
              type: "string",
              enum: [
                "permission_denied",
                "io_error",
                "disk_full",
                "corrupt_file",
                "unsupported_version",
              ],
            },
            unsavedChanges: { type: "integer", minimum: 0 },
            lastSavedAt: { type: "string", format: "date-time" },
            quarantined: { type: "boolean" },
          },
        },
        quiet: {
          type: "object",
          required: ["held", "overflow"],
          properties: {
            held: { type: "integer", minimum: 0 },
            overflow: { type: "integer", minimum: 0 },
            releaseAt: { type: "string", format: "date-time" },
            expiresBeforeRelease: { type: "integer", minimum: 0 },
            storageError: { type: "boolean" },
          },
        },
        pending: { type: "integer", minimum: 0 },
        consecutiveFailures: { type: "integer", minimum: 0 },
        dropped: { type: "integer", minimum: 0 },
        lastError: { type: "string" },
        lastFailureAt: { type: "string", format: "date-time" },
        lastDeliveredAt: { type: "string", format: "date-time" },
        lastDrop: {
          type: "object",
          required: ["id", "reason", "at"],
          properties: {
            id: { type: "string" },
            reason: { type: "string" },
            at: { type: "string", format: "date-time" },
          },
        },
      },
    },
    NotificationCategory: {
      type: "string",
      enum: [
        "attention",
        "completed",
        "failed",
        "budget",
        "watchdog",
        "source_health",
        "pipeline",
      ],
    },
    NotificationPriority: {
      type: "string",
      enum: ["critical", "normal", "low"],
    },
    NotificationTarget: {
      type: "object",
      required: ["id", "channel", "categories", "enabled"],
      properties: {
        id: { type: "string" },
        label: { type: "string" },
        channel: {
          type: "object",
          required: ["source", "thread"],
          properties: {
            source: { type: "string" },
            thread: { type: "string" },
            address: {
              type: "object",
              additionalProperties: { type: "string" },
            },
          },
        },
        categories: {
          oneOf: [
            { type: "string", enum: ["all"] },
            {
              type: "array",
              items: { $ref: "#/components/schemas/NotificationCategory" },
            },
          ],
        },
        minPriority: {
          $ref: "#/components/schemas/NotificationPriority",
        },
        quietHours: {
          type: "object",
          required: ["start", "end"],
          properties: {
            start: { type: "string", example: "23:00" },
            end: { type: "string", example: "07:00" },
            timeZone: { type: "string" },
          },
        },
        reports: {
          type: "array",
          items: { type: "string", enum: ["daily", "weekly"] },
          maxItems: 2,
          uniqueItems: true,
        },
        digest: {
          type: "object",
          required: ["windowMinutes", "categories"],
          properties: {
            windowMinutes: { type: "integer", minimum: 1, maximum: 1440 },
            categories: {
              type: "array",
              items: { $ref: "#/components/schemas/NotificationCategory" },
            },
          },
        },
        enabled: { type: "boolean" },
      },
    },
    NotificationChannelConfigView: {
      type: "object",
      required: ["config", "fields"],
      properties: {
        revision: { type: "string", format: "uuid" },
        config: {
          type: "object",
          additionalProperties: {
            type: "object",
            additionalProperties: { type: "string" },
          },
        },
        fields: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "label", "fields"],
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              fields: {
                type: "array",
                items: {
                  type: "object",
                  required: ["key", "label"],
                  properties: {
                    key: { type: "string" },
                    label: { type: "string" },
                    secret: { type: "boolean" },
                    kind: { type: "string" },
                    placeholder: { type: "string" },
                  },
                },
              },
            },
          },
        },
      },
    },
    NotificationChannelConfigInput: {
      type: "object",
      properties: {
        expectedRevision: { type: "string", format: "uuid" },
        config: {
          type: "object",
          additionalProperties: {
            type: "object",
            additionalProperties: { type: "string" },
          },
        },
      },
      additionalProperties: true,
    },
    NotificationSettings: {
      type: "object",
      required: [
        "version",
        "targets",
        "criticalBypassesQuietHours",
        "rateLimitPerHour",
        "updatedAt",
      ],
      properties: {
        version: { type: "integer", enum: [1] },
        targets: {
          type: "array",
          items: { $ref: "#/components/schemas/NotificationTarget" },
        },
        defaultQuietHours: {
          type: "object",
          required: ["start", "end"],
          properties: {
            start: { type: "string" },
            end: { type: "string" },
            timeZone: { type: "string" },
          },
        },
        criticalBypassesQuietHours: { type: "boolean" },
        rateLimitPerHour: { type: "integer", minimum: 0 },
        expectedUpdatedAt: {
          type: "string",
          format: "date-time",
          writeOnly: true,
          description:
            "Optional. Return 409 if settings have changed since this revision.",
        },
        updatedAt: { type: "string", format: "date-time" },
      },
    },
    NotificationSettingsResponse: {
      type: "object",
      required: ["settings"],
      properties: {
        settings: { $ref: "#/components/schemas/NotificationSettings" },
      },
    },
    NotificationSettingsInput: {
      type: "object",
      properties: {
        settings: { $ref: "#/components/schemas/NotificationSettings" },
      },
      additionalProperties: true,
    },
    NotificationHistoryExport: z.toJSONSchema(notificationHistoryExport, {
      target: "openapi-3.0",
    }),
    NotificationDeliveryRecord: {
      type: "object",
      required: ["id", "targetId", "eventId", "at", "transport", "status"],
      properties: {
        id: { type: "string" },
        targetId: { type: "string" },
        eventId: { type: "string" },
        at: { type: "string", format: "date-time" },
        transport: { type: "string", enum: ["channel", "app"] },
        channel: { type: "string" },
        status: {
          type: "string",
          enum: ["queued", "accepted", "failed", "unknown", "skipped"],
        },
        reason: { type: "string" },
        nextAttemptAt: { type: "string", format: "date-time" },
        attempts: { type: "array", items: { type: "object" } },
        test: { type: "boolean", description: "Core recorded a channel test" },
        retryId: {
          type: "string",
          format: "uuid",
          description: "Available during local retry backoff only",
        },
        confirmedAt: {
          type: "string",
          format: "date-time",
          description:
            "Manual receipt confirmation, independent of provider status",
        },
        receiptExpiresAt: { type: "string", format: "date-time" },
        receivedAt: {
          type: "string",
          format: "date-time",
          description: "First authorized receiver report",
        },
        clickedAt: {
          type: "string",
          format: "date-time",
          description: "First authenticated link open",
        },
      },
    },
    NotificationHistory: {
      type: "object",
      required: ["items"],
      properties: {
        items: {
          type: "array",
          items: { $ref: "#/components/schemas/NotificationDeliveryRecord" },
        },
        nextOffset: { type: "integer", minimum: 0 },
      },
    },
    NotificationStatus: {
      type: "object",
      required: ["pending", "dropped", "unknown", "targets"],
      properties: {
        pending: { type: "integer", minimum: 0 },
        dropped: { type: "integer", minimum: 0 },
        unknown: { type: "integer", minimum: 0 },
        lastError: { type: "string" },
        lastFailureAt: { type: "string", format: "date-time" },
        targets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              targetId: { type: "string" },
              latestTest: {
                $ref: "#/components/schemas/NotificationDeliveryRecord",
              },
            },
            additionalProperties: true,
          },
        },
      },
    },
    NotificationRetryRequest: {
      type: "object",
      required: ["retryId"],
      properties: { retryId: { type: "string", format: "uuid" } },
    },
    NotificationPreviewRequest: z.toJSONSchema(notificationPreview, {
      target: "openapi-3.0",
    }),
    NotificationPreview: {
      type: "object",
      required: [
        "category",
        "priority",
        "updatedAt",
        "adapterRevision",
        "targets",
      ],
      properties: {
        category: { type: "string" },
        priority: { type: "string" },
        updatedAt: { type: "string" },
        adapterRevision: { type: "string", format: "uuid" },
        targets: {
          type: "array",
          items: {
            type: "object",
            required: ["targetId", "available", "decision"],
            properties: {
              targetId: { type: "string" },
              available: { type: "boolean" },
              decision: {
                type: "string",
                enum: [
                  "queue",
                  "quiet",
                  "digest",
                  "filtered",
                  "duplicate",
                  "disabled",
                  "unavailable",
                  "rate_limited",
                ],
              },
              notBefore: { type: "string", format: "date-time" },
            },
          },
        },
      },
    },
    NotificationTestRequest: {
      type: "object",
      required: ["targetId"],
      description:
        "For guarded sends include requestId, expectedUpdatedAt and adapterRevision together. Repeated IDs or stale previews return 409.",
      properties: {
        targetId: { type: "string" },
        requestId: { type: "string", pattern: "^[a-f0-9]{32}$" },
        expectedUpdatedAt: { type: "string" },
        adapterRevision: { type: "string", format: "uuid" },
        trackReceipt: {
          type: "boolean",
          default: false,
          description:
            "Include a 15-minute test link. Requires authentication and an HTTPS or loopback Origin matching the Core host and port.",
        },
      },
    },
    NotificationTestReceiptRequest: z.toJSONSchema(notificationTestReceipt, {
      target: "openapi-3.0",
    }),
    NotificationTestReceipt: {
      type: "object",
      required: ["at"],
      properties: { at: { type: "string", format: "date-time" } },
    },
    NotificationTestResult: {
      type: "object",
      required: ["ok", "targetId", "status", "eventId", "recorded"],
      properties: {
        ok: { type: "boolean" },
        targetId: { type: "string" },
        eventId: { type: "string" },
        recorded: {
          type: "boolean",
          description: "Core retained the test outcome",
        },
        status: {
          type: "string",
          enum: ["sent", "retry", "discard", "unknown"],
        },
        reason: { type: "string" },
      },
    },
    NotificationTestConfirmationRequest: {
      type: "object",
      required: ["targetId", "eventId"],
      properties: {
        targetId: { type: "string" },
        eventId: { type: "string" },
      },
    },
    NotificationTestConfirmation: {
      type: "object",
      required: ["confirmedAt"],
      properties: { confirmedAt: { type: "string", format: "date-time" } },
    },
    NotificationSendRequest: {
      type: "object",
      required: ["category", "priority", "title", "body"],
      properties: {
        id: {
          type: "string",
          description:
            "Stable deduplication key; omitted ids are generated per request.",
        },
        category: { $ref: "#/components/schemas/NotificationCategory" },
        priority: { $ref: "#/components/schemas/NotificationPriority" },
        title: { type: "string" },
        body: { type: "string" },
        deepLink: { type: "string" },
        ticketId: { type: "string" },
        goalId: { type: "string" },
        resource: {
          type: "object",
          required: ["kind", "id"],
          properties: {
            kind: { type: "string" },
            id: { type: "string" },
          },
        },
        createdAt: { type: "string", format: "date-time" },
      },
    },
    NotificationSendResult: {
      type: "object",
      required: ["ok", "id", "targets", "skipped"],
      properties: {
        ok: { type: "boolean" },
        id: { type: "string" },
        targets: { type: "array", items: { type: "string" } },
        skipped: { type: "integer", minimum: 0 },
      },
    },
  };
}
