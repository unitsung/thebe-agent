export function messagingSchemas() {
  return {
    ImChat: {
      type: "object",
      required: ["kind", "id"],
      properties: {
        kind: { type: "string", enum: ["direct", "group"] },
        id: { type: "string" },
        threadId: {
          type: "string",
          description:
            "Platform forum topic or thread id, when the platform addresses one.",
        },
        title: { type: "string" },
      },
    },
    ImCapabilities: {
      type: "object",
      required: ["proactive", "replyOnly", "recall", "media", "maxTextLength"],
      properties: {
        proactive: { type: "boolean" },
        replyOnly: { type: "boolean" },
        replyWindowMs: { type: "integer", minimum: 0 },
        maxMessagesPerWindow: { type: "integer", minimum: 1 },
        recall: { type: "boolean" },
        media: {
          type: "boolean",
          description:
            "True only when this adapter can fetch inbound media and send bounded images or files.",
        },
        maxTextLength: { type: "integer", minimum: 1 },
        markdown: { type: "boolean" },
        threads: { type: "boolean" },
        typing: { type: "boolean" },
      },
    },
    ImPlatformInfo: {
      type: "object",
      required: ["platform", "credentials", "login"],
      properties: {
        platform: { type: "string" },
        credentials: {
          type: "array",
          items: {
            type: "object",
            required: ["key"],
            properties: {
              key: { type: "string" },
              label: { type: "string" },
              required: { type: "boolean" },
              secret: { type: "boolean" },
            },
          },
        },
        login: { type: "boolean" },
      },
    },
    ImPlatformList: {
      type: "object",
      required: ["ok", "platforms"],
      properties: {
        ok: { type: "boolean" },
        platforms: {
          type: "array",
          items: { $ref: "#/components/schemas/ImPlatformInfo" },
        },
      },
    },
    ImChannel: {
      type: "object",
      required: [
        "id",
        "platform",
        "label",
        "enabled",
        "health",
        "source",
        "bindings",
      ],
      properties: {
        id: { type: "string" },
        platform: { type: "string" },
        label: { type: "string" },
        enabled: { type: "boolean" },
        createdAt: { type: "string", format: "date-time" },
        source: { type: "string", enum: ["settings", "environment"] },
        health: {
          type: "object",
          required: ["state"],
          properties: {
            state: {
              type: "string",
              enum: [
                "stopped",
                "starting",
                "connected",
                "needs_login",
                "error",
              ],
            },
            detail: { type: "string" },
            code: { type: "string" },
            since: { type: "string", format: "date-time" },
            retryAt: { type: "string", format: "date-time" },
          },
        },
        capabilities: { $ref: "#/components/schemas/ImCapabilities" },
        bindings: { type: "integer", minimum: 0 },
        lastInboundAt: { type: "string", format: "date-time" },
        lastOutboundAt: { type: "string", format: "date-time" },
        lastError: { type: "string" },
      },
    },
    ImChannels: {
      type: "object",
      required: ["ok", "channels"],
      properties: {
        ok: { type: "boolean" },
        channels: {
          type: "array",
          items: { $ref: "#/components/schemas/ImChannel" },
        },
      },
    },
    ImChannelResult: {
      type: "object",
      required: ["ok", "channel"],
      properties: {
        ok: { type: "boolean" },
        channel: { $ref: "#/components/schemas/ImChannel" },
      },
    },
    ImAddChannelRequest: {
      type: "object",
      required: ["platform"],
      properties: {
        platform: {
          type: "string",
          description:
            "Registered platform id; the built-in adapter is telegram.",
        },
        label: { type: "string" },
        credentials: {
          type: "object",
          additionalProperties: { type: "string" },
          writeOnly: true,
          description:
            "Platform-declared credential fields. Stored in an owner-only file and never returned.",
        },
        token: {
          type: "string",
          writeOnly: true,
          deprecated: true,
          description:
            "Telegram shorthand for credentials.token; responses never include it.",
        },
      },
    },
    ImBinding: {
      type: "object",
      required: ["id", "accountId", "chat", "sessionId", "role", "createdAt"],
      properties: {
        id: { type: "string" },
        accountId: { type: "string" },
        chat: { $ref: "#/components/schemas/ImChat" },
        sessionId: { type: "string", enum: ["thebe-main"] },
        role: { type: "string", enum: ["owner", "guest"] },
        senderId: {
          type: "string",
          description:
            "Platform sender id pinned for an owner binding; only this sender may prompt.",
        },
        createdAt: { type: "string", format: "date-time" },
      },
    },
    ImBindingResult: {
      type: "object",
      required: ["ok", "binding"],
      properties: {
        ok: { type: "boolean" },
        binding: { $ref: "#/components/schemas/ImBinding" },
      },
    },
    ImBindRequest: {
      type: "object",
      required: ["accountId", "chat"],
      properties: {
        accountId: { type: "string" },
        chat: { $ref: "#/components/schemas/ImChat" },
        role: { type: "string", enum: ["owner", "guest"] },
        sessionId: { type: "string", enum: ["thebe-main"] },
        senderId: {
          type: "string",
          description:
            "Optional owner sender id; it must match the last sender observed in the chat. When omitted, the observed sender is pinned.",
        },
      },
    },
    ImStatus: {
      type: "object",
      required: ["ok", "channels", "pending"],
      properties: {
        ok: { type: "boolean" },
        channels: {
          type: "array",
          items: { $ref: "#/components/schemas/ImChannel" },
        },
        pending: { type: "integer", minimum: 0 },
      },
    },
    ImConversationList: {
      type: "object",
      required: ["ok", "conversations"],
      properties: {
        ok: { type: "boolean" },
        conversations: {
          type: "array",
          items: {
            type: "object",
            properties: {
              accountId: { type: "string" },
              platform: { type: "string" },
              chat: { $ref: "#/components/schemas/ImChat" },
              lastSeenAt: { type: "string", format: "date-time" },
              binding: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  role: { type: "string", enum: ["owner", "guest"] },
                  sessionId: { type: "string" },
                  senderId: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
    ImChannelTestRequest: {
      type: "object",
      additionalProperties: false,
      properties: {
        bindingId: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description:
            "ID of a direct owner binding on this account. Omit only for a single owner.",
        },
      },
    },
    ImChannelTestResult: {
      allOf: [
        { $ref: "#/components/schemas/ImSendResult" },
        {
          type: "object",
          properties: {
            bindingId: { type: "string" },
            mode: { type: "string", enum: ["reply", "proactive"] },
          },
        },
      ],
    },
    ImSendRequest: {
      type: "object",
      required: ["accountId", "chat"],
      properties: {
        accountId: { type: "string" },
        chat: { $ref: "#/components/schemas/ImChat" },
        text: {
          type: "string",
          description:
            "Required when media is absent. A caption when media is present.",
        },
        media: {
          type: "array",
          maxItems: 8,
          items: {
            type: "object",
            required: ["kind", "mediaType", "data"],
            properties: {
              kind: {
                type: "string",
                enum: ["image", "audio", "video", "file"],
              },
              mediaType: { type: "string" },
              data: {
                type: "string",
                description:
                  "Standard base64. Each decoded item is at most 2,000,000 bytes; caller filesystem paths are not accepted.",
              },
              filename: { type: "string", maxLength: 120 },
            },
          },
        },
        mode: { type: "string", enum: ["reply", "proactive"] },
        replyTo: { type: "string" },
        contextToken: { type: "string" },
        idempotencyKey: { type: "string" },
      },
    },
    ImSendResult: {
      type: "object",
      required: ["ok", "status"],
      properties: {
        ok: { type: "boolean" },
        status: {
          type: "string",
          enum: ["sent", "retry", "discard", "unknown"],
        },
        platformMessageId: { type: "string" },
        reason: { type: "string" },
      },
    },
    ImRecallRequest: {
      type: "object",
      required: ["accountId", "chat", "messageId"],
      properties: {
        accountId: { type: "string" },
        chat: { $ref: "#/components/schemas/ImChat" },
        messageId: {
          type: "string",
          description:
            "A platform message id Core sent or observed. Platform time and role limits still apply.",
        },
      },
    },
    ImRecallResult: {
      type: "object",
      required: ["ok", "status"],
      properties: {
        ok: { type: "boolean" },
        status: {
          type: "string",
          enum: ["recalled", "retry", "discard", "unknown"],
        },
        reason: { type: "string" },
      },
    },
    ImLoginStartRequest: {
      type: "object",
      required: ["platform"],
      properties: {
        platform: { type: "string" },
        label: { type: "string" },
      },
    },
    ImLoginCodeRequest: {
      type: "object",
      required: ["code"],
      properties: {
        code: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
    ImLogin: {
      type: "object",
      required: ["id", "platform", "kind", "expiresAt", "state"],
      properties: {
        id: { type: "string" },
        platform: { type: "string" },
        kind: { type: "string", enum: ["qr", "link", "code"] },
        content: {
          type: "string",
          description:
            "QR payload or login URL. Returned only when the login begins; never persisted or logged.",
        },
        expiresAt: { type: "string", format: "date-time" },
        state: {
          type: "string",
          enum: [
            "pending",
            "scanned",
            "need_verifycode",
            "confirmed",
            "expired",
            "failed",
            "cancelled",
          ],
        },
        detail: { type: "string" },
        retryAfterMs: { type: "integer", minimum: 0 },
        accountId: {
          type: "string",
          description: "Set when a confirmed login created an IM channel.",
        },
      },
    },
    ImLoginResult: {
      type: "object",
      required: ["ok", "login"],
      properties: {
        ok: { type: "boolean" },
        login: { $ref: "#/components/schemas/ImLogin" },
      },
    },
  };
}
