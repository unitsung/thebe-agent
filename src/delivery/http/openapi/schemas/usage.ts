import { z } from "zod";
import {
  costBudgetUpdate,
  costBudgetStatus,
  modelPrice,
  modelPriceUpdate,
} from "../../../../agent/observability/usage/types.ts";

/** A count with the median and 95th percentile of what was counted. */
const SPREAD = {
  type: "object",
  required: ["count"],
  properties: {
    count: { type: "integer" },
    p50: { type: "number" },
    p95: { type: "number" },
  },
} as const;

export function usageSchemas() {
  return {
    OAuthAuthorizeRequest: {
      type: "object",
      properties: {
        force: {
          type: "boolean",
          description:
            "Start a new OAuth flow even when the current credential is connected.",
        },
      },
    },
    OAuthAuthorizeResult: {
      type: "object",
      required: ["ok", "providerId"],
      properties: {
        ok: { type: "boolean" },
        providerId: { type: "string" },
        connected: { type: "boolean" },
        pending: { type: "boolean" },
        url: { type: "string", format: "uri" },
        instructions: { type: "string" },
        deviceCode: { type: "object", additionalProperties: true },
      },
    },
    OAuthPairingCode: {
      type: "object",
      required: ["ok", "code", "expiresAt", "issuer", "resource"],
      properties: {
        issuer: { type: "string" },
        resource: { type: "string" },
        ok: { type: "boolean" },
        code: { type: "string" },
        expiresAt: { type: "string", format: "date-time" },
      },
    },
    OAuthConnection: {
      type: "object",
      required: [
        "id",
        "clientId",
        "clientName",
        "scopes",
        "createdAt",
        "refreshToken",
      ],
      properties: {
        id: { type: "string" },
        clientId: { type: "string" },
        clientName: { type: "string" },
        scopes: {
          type: "array",
          items: { type: "string" },
        },
        createdAt: { type: "string", format: "date-time" },
        expiresAt: { type: "string", format: "date-time" },
        refreshToken: { type: "boolean" },
      },
    },
    OAuthConnectionList: {
      type: "object",
      required: ["connections"],
      properties: {
        connections: {
          type: "array",
          items: { $ref: "#/components/schemas/OAuthConnection" },
        },
      },
    },
    AuditRecord: {
      type: "object",
      required: [
        "id",
        "timestamp",
        "method",
        "parameterHash",
        "responseBytes",
        "budgetConsumed",
        "redactionFired",
      ],
      properties: {
        id: { type: "string" },
        timestamp: { type: "string" },
        method: { type: "string" },
        parameterHash: { type: "string" },
        summary: {
          type: "string",
          description:
            "For a call that changes something: its arguments, redacted and shortened.",
        },
        responseBytes: { type: "number" },
        budgetConsumed: { type: "number" },
        redactionFired: { type: "boolean" },
        identity: { type: "string" },
        version: { type: "string" },
        source: { type: "string" },
        sessionId: { type: "string" },
        result: { type: "string", enum: ["ok", "error", "denied"] },
        durationMs: { type: "number" },
      },
    },
    BackgroundBudgetUpdate: {
      type: "object",
      properties: {
        dailyTokens: {
          type: "integer",
          minimum: 0,
          description:
            "Autonomous input + output + cache-write tokens per server-local calendar day. Zero pauses autonomous work.",
        },
        weeklyTokens: {
          type: "integer",
          nullable: true,
          minimum: 0,
          description:
            "Limit per server-local calendar week, starting Monday. Null removes the limit; zero pauses autonomous work.",
        },
        monthlyTokens: {
          type: "integer",
          nullable: true,
          minimum: 0,
          description:
            "Limit per server-local calendar month. Null removes the limit; zero pauses autonomous work.",
        },
        thresholds: {
          type: "array",
          items: {
            type: "number",
            minimum: 0,
            exclusiveMinimum: true,
            maximum: 1,
          },
          description:
            "Threshold ratios greater than 0 and at most 1 at which to alert the owner.",
        },
      },
    },
    BackgroundBudgetSuggestionDecision: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["accept", "ignore"] },
      },
    },
    CostBudgetUpdate: z.toJSONSchema(costBudgetUpdate, {
      target: "openapi-3.0",
      io: "input",
    }),
    CostBudget: z.toJSONSchema(costBudgetStatus, { target: "openapi-3.0" }),
    ModelPriceUpdate: z.toJSONSchema(modelPriceUpdate, {
      target: "openapi-3.0",
      io: "input",
    }),
    ModelPrice: z.toJSONSchema(modelPrice, { target: "openapi-3.0" }),
    TokenTotals: {
      type: "object",
      required: [
        "input",
        "output",
        "cacheRead",
        "cacheWrite",
        "total",
        "runs",
        "cost",
      ],
      properties: {
        input: { type: "integer", description: "Uncached input tokens." },
        output: { type: "integer" },
        cacheRead: { type: "integer" },
        cacheWrite: { type: "integer" },
        total: {
          type: "integer",
          description: "Input, output, cache reads and cache writes.",
        },
        runs: {
          type: "integer",
          description: "Runs reporting a positive token delta.",
        },
        cost: {
          type: "number",
          description:
            "Estimated USD from positive runtime deltas or configured rates. Check unpricedRuns for incomplete coverage.",
        },
        unpricedRuns: {
          type: "integer",
          description:
            "Runs with no verified price, including legacy runs. Omitted when zero.",
        },
        fallbackRuns: {
          type: "integer",
          description: "Runs estimated with user rates. Omitted when zero.",
        },
      },
    },
    TokenAttribution: {
      type: "object",
      description:
        "Independent breakdown of current server-local day totals for one dimension. At most 1,024 distinct IDs are retained per day for 365 days. Never add totals across dimensions.",
      required: ["rows", "other", "truncated"],
      properties: {
        rows: {
          type: "array",
          maxItems: 50,
          description:
            "Largest known amounts by estimated cost, then tokens. IDs are stable pseudonyms except for the main session and built-in expert names.",
          items: {
            allOf: [
              { $ref: "#/components/schemas/TokenTotals" },
              {
                type: "object",
                required: ["id"],
                properties: { id: { type: "string" } },
              },
            ],
          },
        },
        other: {
          description:
            "All remaining totals including legacy, unknown, ambiguous and overflow records.",
          allOf: [{ $ref: "#/components/schemas/TokenTotals" }],
        },
        truncated: { type: "boolean" },
      },
    },
    TokenUsageReport: {
      type: "object",
      required: [
        "generatedAt",
        "totals",
        "history",
        "models",
        "providers",
        "costBudget",
        "modelPrices",
      ],
      properties: {
        generatedAt: { type: "string", format: "date-time" },
        totals: { $ref: "#/components/schemas/TokenTotals" },
        attribution: {
          type: "object",
          required: ["session", "task", "expert", "rule"],
          properties: {
            session: { $ref: "#/components/schemas/TokenAttribution" },
            task: { $ref: "#/components/schemas/TokenAttribution" },
            expert: { $ref: "#/components/schemas/TokenAttribution" },
            rule: { $ref: "#/components/schemas/TokenAttribution" },
          },
        },
        costBudget: { $ref: "#/components/schemas/CostBudget" },
        modelPrices: {
          type: "array",
          items: { $ref: "#/components/schemas/ModelPrice" },
        },
        previous: {
          type: "object",
          description:
            "Preceding equal calendar window when both fit 365-day retention.",
          required: ["from", "to", "totals"],
          properties: {
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
            totals: { $ref: "#/components/schemas/TokenTotals" },
          },
        },
        providers: {
          type: "array",
          items: {
            allOf: [
              { $ref: "#/components/schemas/TokenTotals" },
              {
                type: "object",
                required: ["providerId"],
                properties: { providerId: { type: "string" } },
              },
            ],
          },
        },
        history: {
          type: "array",
          items: {
            allOf: [
              { $ref: "#/components/schemas/TokenTotals" },
              {
                type: "object",
                required: ["day"],
                properties: { day: { type: "string", format: "date" } },
              },
            ],
          },
        },
        models: {
          type: "array",
          items: {
            allOf: [
              { $ref: "#/components/schemas/TokenTotals" },
              {
                type: "object",
                required: ["providerId", "modelId"],
                properties: {
                  providerId: { type: "string" },
                  modelId: { type: "string" },
                },
              },
            ],
          },
        },
      },
    },
    BackgroundUsageTokens: {
      type: "object",
      required: [
        "input",
        "output",
        "cacheWrite",
        "cacheRead",
        "counted",
        "cost",
      ],
      properties: {
        input: { type: "integer" },
        output: { type: "integer" },
        cacheWrite: { type: "integer" },
        cacheRead: {
          type: "integer",
          description: "Reported but not counted against the budget.",
        },
        counted: {
          type: "integer",
          description: "input + output + cacheWrite.",
        },
        cost: {
          type: "number",
          description: "Estimated USD cost reported by the runtime.",
        },
      },
    },
    BackgroundBudgetPeriod: {
      type: "object",
      required: [
        "period",
        "start",
        "limit",
        "used",
        "remaining",
        "resetsAt",
        "paused",
      ],
      properties: {
        period: { type: "string", enum: ["day", "week", "month"] },
        start: { type: "string", format: "date" },
        limit: { type: "integer", nullable: true },
        used: { type: "integer" },
        remaining: { type: "integer", nullable: true },
        resetsAt: { type: "string", format: "date-time" },
        paused: { type: "boolean" },
      },
    },
    BackgroundBudgetSummary: {
      type: "object",
      required: ["generatedAt", "day", "budget", "usage", "history"],
      properties: {
        generatedAt: { type: "string", format: "date-time" },
        day: { type: "string", format: "date" },
        budget: {
          type: "object",
          required: [
            "dailyTokens",
            "weeklyTokens",
            "monthlyTokens",
            "remainingTokens",
            "paused",
            "resetsAt",
            "periods",
            "thresholds",
            "notifiedThresholds",
          ],
          properties: {
            dailyTokens: { type: "integer" },
            weeklyTokens: { type: "integer", nullable: true },
            monthlyTokens: { type: "integer", nullable: true },
            remainingTokens: {
              type: "integer",
              description: "Smallest remainder across the configured limits.",
            },
            paused: {
              type: "boolean",
              description: "True when any configured limit is spent.",
            },
            resetsAt: {
              type: "string",
              format: "date-time",
              description:
                "When paused, the reset that lets work resume; otherwise the next local midnight.",
            },
            pausedPeriod: { type: "string", enum: ["day", "week", "month"] },
            pausedNotice: { type: "string" },
            periods: {
              type: "array",
              description: "Day, week and month in that order.",
              items: { $ref: "#/components/schemas/BackgroundBudgetPeriod" },
            },
            thresholds: {
              type: "array",
              items: { type: "number" },
            },
            notifiedThresholds: {
              type: "array",
              items: { type: "number" },
            },
          },
        },
        usage: { $ref: "#/components/schemas/BackgroundUsageTokens" },
        history: {
          type: "array",
          items: {
            allOf: [
              { $ref: "#/components/schemas/BackgroundUsageTokens" },
              {
                type: "object",
                required: ["day"],
                properties: {
                  day: { type: "string", format: "date" },
                },
              },
            ],
          },
        },
        suggestion: {
          type: "object",
          required: [
            "id",
            "status",
            "basedOnDays",
            "p95Tokens",
            "dailyTokens",
            "createdAt",
          ],
          properties: {
            id: { type: "string" },
            status: {
              type: "string",
              enum: ["pending", "accepted", "ignored"],
            },
            basedOnDays: { type: "integer" },
            p95Tokens: { type: "integer" },
            dailyTokens: { type: "integer" },
            createdAt: { type: "string", format: "date-time" },
            resolvedAt: { type: "string", format: "date-time" },
          },
        },
      },
    },
    MetricsSummary: {
      type: "object",
      required: ["windowDays", "generatedAt", "goals", "approvals", "gateway"],
      properties: {
        windowDays: { type: "integer" },
        generatedAt: { type: "string" },
        goals: {
          type: "object",
          required: ["started", "outcomes", "observeOnly", "completionSeconds"],
          properties: {
            started: { type: "integer" },
            outcomes: {
              type: "object",
              properties: {
                succeeded: { type: "integer" },
                failed: { type: "integer" },
                blocked: { type: "integer" },
                cancelled: { type: "integer" },
                running: { type: "integer" },
                paused: { type: "integer" },
              },
            },
            observeOnly: { type: "integer" },
            completionSeconds: SPREAD,
          },
        },
        approvals: {
          type: "object",
          required: ["decided", "pending", "waitSeconds"],
          properties: {
            decided: { type: "integer" },
            pending: { type: "integer" },
            waitSeconds: SPREAD,
          },
        },
        gateway: {
          type: "object",
          required: ["calls", "denied", "errors", "byCaller"],
          properties: {
            calls: { type: "integer" },
            denied: { type: "integer" },
            errors: { type: "integer" },
            byCaller: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  identity: { type: "string" },
                  calls: { type: "integer" },
                  denied: { type: "integer" },
                  errors: { type: "integer" },
                },
              },
            },
          },
        },
      },
    },
    AuditList: {
      type: "object",
      required: ["entries"],
      properties: {
        entries: {
          type: "array",
          items: { $ref: "#/components/schemas/AuditRecord" },
        },
        nextCursor: { type: "string" },
      },
    },
  };
}
