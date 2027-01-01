import { operationsReport } from "../../../../agent/observability/report-schema.ts";
import { z } from "zod";
import {
  classifierModel,
  classifierComparison,
} from "../../../../agent/events/eval/classifier-schema.ts";
import {
  inspectionIncidentHistory,
  incidentRestart,
  repairTarget,
} from "../../../../agent/orchestration/schedules/incident-schema.ts";
import {
  recipeInput,
  recipeSchedule,
} from "../../../../agent/orchestration/schedules/recipe-schema.ts";

export function schedulesSchemas() {
  const requestId = {
    type: "string",
    pattern: "^[a-f0-9]{32}$",
    description:
      "Optional request ID for a Goal schedule. Retried creates reuse the existing schedule. Replayed runs return 409 for the most recent 32 manual IDs.",
  };
  return {
    ScheduleCreate: {
      oneOf: [
        {
          allOf: [
            { $ref: "#/components/schemas/GoalScheduleInput" },
            { type: "object", properties: { requestId } },
          ],
        },
        { $ref: "#/components/schemas/RecipeScheduleInput" },
      ],
    },
    ScheduleRun: {
      type: "object",
      additionalProperties: false,
      properties: {
        requestId,
        expectedUpdatedAt: {
          type: "string",
          format: "date-time",
          description: "Refuse dispatch if the schedule changed since review.",
        },
      },
    },
    OperationsReport: z.toJSONSchema(operationsReport, {
      target: "openapi-3.0",
    }),
    ProductGoalRun: {
      type: "object",
      required: [
        "id",
        "goalId",
        "sessionId",
        "status",
        "createdAt",
        "updatedAt",
      ],
      properties: {
        id: { type: "string" },
        goalId: { type: "string" },
        sessionId: { type: "string" },
        status: { type: "string" },
        role: { type: "string" },
        progress: { type: "number" },
        currentStep: { type: "string" },
        createdAt: { type: "string" },
        updatedAt: { type: "string" },
      },
    },
    RecipeScheduleInput: z.toJSONSchema(recipeInput, {
      target: "openapi-3.0",
      io: "input",
    }),
    RecipeSchedule: z.toJSONSchema(recipeSchedule, {
      target: "openapi-3.0",
    }),
    InspectionIncidentHistory: z.toJSONSchema(inspectionIncidentHistory, {
      target: "openapi-3.0",
    }),
    InspectionTarget: z.toJSONSchema(repairTarget, { target: "openapi-3.0" }),
    InspectionRestart: z.toJSONSchema(incidentRestart, {
      target: "openapi-3.0",
    }),
    ScheduleInput: {
      oneOf: [
        { $ref: "#/components/schemas/GoalScheduleInput" },
        { $ref: "#/components/schemas/RecipeScheduleInput" },
      ],
    },
    Schedule: {
      oneOf: [
        { $ref: "#/components/schemas/GoalSchedule" },
        { $ref: "#/components/schemas/RecipeSchedule" },
      ],
    },
    ScheduleList: {
      anyOf: [
        { $ref: "#/components/schemas/GoalScheduleList" },
        {
          type: "object",
          required: ["schedules"],
          properties: {
            schedules: {
              type: "array",
              items: { $ref: "#/components/schemas/RecipeSchedule" },
            },
          },
        },
      ],
    },
    GoalScheduleInput: {
      type: "object",
      required: ["title", "goal", "startAt"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 200 },
        goal: { type: "string", minLength: 1, maxLength: 16000 },
        startAt: { type: "string", format: "date-time" },
        intervalMinutes: {
          type: "integer",
          minimum: 5,
          maximum: 525600,
          description:
            "Fixed elapsed minutes; omitted means one shot. Missed intervals are not replayed.",
        },
        cron: {
          type: "string",
          maxLength: 100,
          description:
            "Five-field cron (minute hour day-of-month month day-of-week) read in timeZone, instead of intervalMinutes. startAt is the earliest run. Missed runs are not replayed.",
        },
        timeZone: {
          type: "string",
          description:
            "IANA zone the cron is read in, such as Asia/Shanghai; defaults to the Core host's zone.",
        },
        criteria: {
          type: "array",
          maxItems: 32,
          items: { type: "string", minLength: 1, maxLength: 2000 },
        },
        maxIterations: {
          type: "integer",
          minimum: 1,
          description:
            "Optional positive checkpoint budget; defaults to 8. There is no fixed upper bound.",
        },
        acceptMode: {
          type: "string",
          enum: ["auto", "observe"],
          description:
            "observe runs each occurrence read-only: its worker has no edit, write or shell tool and reports what it found and would do.",
        },
        allowAsk: {
          type: "boolean",
          description:
            "Each occurrence's worker may ask the person one question mid-run.",
        },
        reviewBeforeDone: {
          type: "boolean",
          description:
            "Each occurrence waits for the person to accept after it passes its independent review.",
        },
        model: {
          type: "object",
          required: ["providerId", "modelId"],
          description:
            "Model for each occurrence's Goal session; its workers and reviewer use it. Omitted means the host default.",
          properties: {
            providerId: { type: "string" },
            modelId: { type: "string" },
          },
        },
      },
    },
    GoalSchedule: {
      allOf: [
        { $ref: "#/components/schemas/GoalScheduleInput" },
        {
          type: "object",
          required: ["id", "enabled", "createdAt", "updatedAt"],
          properties: {
            id: { type: "string" },
            enabled: { type: "boolean" },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
            nextRunAt: { type: "string", format: "date-time" },
            lastRunAt: { type: "string", format: "date-time" },
            lastSessionId: { type: "string" },
            recentSessionIds: {
              type: "array",
              maxItems: 20,
              items: { type: "string" },
              description: "Recent Goal sessions, newest first.",
            },
            lastError: { type: "string" },
            dispatching: { type: "boolean" },
          },
        },
      ],
    },
    GoalScheduleEnabled: {
      type: "object",
      required: ["enabled"],
      properties: { enabled: { type: "boolean" } },
    },
    GoalScheduleList: {
      type: "object",
      required: ["schedules"],
      properties: {
        schedules: {
          type: "array",
          items: { $ref: "#/components/schemas/GoalSchedule" },
        },
      },
    },
    PolicyRule: {
      type: "object",
      required: ["id", "text"],
      properties: { id: { type: "string" }, text: { type: "string" } },
    },
    Policy: {
      type: "object",
      required: ["rules", "acceptMode", "revision", "updatedAt"],
      properties: {
        eventConditions: {
          type: "integer",
          enum: [1],
          description:
            "Supports exact event conditions before classifier evaluation.",
        },
        rules: {
          type: "array",
          items: { $ref: "#/components/schemas/PolicyRule" },
        },
        acceptMode: {
          type: "string",
          enum: ["off", "observe", "auto"],
          description:
            "off: record events, weigh none. observe (the default): weigh each against the rules and record what Core WOULD have taken on; it takes on nothing. auto: a positive assessment is taken on as a Ticket, which an executor carries out within its Mandate. The rules are the authority; nothing acts until the person picks auto.",
        },
        modes: {
          type: "array",
          items: { type: "string" },
          description:
            "The accept modes this Core has, so a client offers auto only where it exists. Sent in responses; an older Core does not send it.",
        },
        model: {
          type: "object",
          properties: {
            providerId: { type: "string" },
            modelId: { type: "string" },
          },
          description:
            "The model that weighs events; unset means Core's default.",
        },
        classifier: z.toJSONSchema(classifierModel, { target: "openapi-3.0" }),
        revision: { type: "integer" },
        updatedAt: { type: "string", format: "date-time" },
      },
    },
    PolicyInput: {
      type: "object",
      description:
        "Any of these; what is left out stays as it was. rules is a list of plain-language strings (at most 20, 500 characters each). model: null returns to Core's default.",
      properties: {
        expectedRevision: {
          type: "integer",
          description:
            "Fail with HTTP 409 when the stored policy revision has changed.",
        },
        rules: { type: "array", items: { type: "string" } },
        acceptMode: { type: "string", enum: ["off", "observe", "auto"] },
        classifier: {
          ...z.toJSONSchema(classifierModel, { target: "openapi-3.0" }),
          nullable: true,
          description:
            "Optional rule comparison only. Sends rules and limited event facts to the chosen provider. Use null to disable.",
        },
        model: {
          type: "object",
          nullable: true,
          properties: {
            providerId: { type: "string" },
            modelId: { type: "string" },
          },
        },
      },
    },
    DecisionList: {
      type: "object",
      required: ["decisions"],
      properties: {
        decisions: {
          type: "array",
          items: { $ref: "#/components/schemas/Decision" },
        },
      },
    },
    Decision: {
      type: "object",
      description:
        "What Eval decided about the events on one thread. In observe a positive assessment is outcome ignore with wouldAccept true. In auto, outcome accept means it was taken on as a Ticket (ticketId, goalId); a positive assessment that was not taken on stays ignore with wouldAccept and notTakenOn. unavailable means no answer could be had (limit, timeout, bad reply): never read it as a no.",
      required: [
        "id",
        "evalId",
        "thread",
        "triggerIds",
        "at",
        "outcome",
        "matchedRuleIds",
        "reason",
        "policyVersion",
        "decidedAt",
      ],
      properties: {
        id: { type: "string" },
        evalId: { type: "string" },
        classifierComparison: z.toJSONSchema(classifierComparison, {
          target: "openapi-3.0",
        }),
        thread: {
          type: "string",
          description: "e.g. resource:container:emby",
        },
        triggerIds: { type: "array", items: { type: "string" } },
        correlationIds: {
          type: "array",
          items: { type: "string" },
          description:
            "Durable relations that made related Threads available as context to this Eval. Correlation never routes or authorizes.",
        },
        at: { type: "string", format: "date-time" },
        outcome: {
          type: "string",
          enum: ["accept", "stop", "ignore", "unavailable"],
        },
        wouldAccept: { type: "boolean" },
        matchedRuleIds: { type: "array", items: { type: "string" } },
        matchedRules: {
          type: "array",
          description:
            "The matched Policy rules as they read when the Decision was made, so a person can later accept a candidate after a Policy edit.",
          items: {
            type: "object",
            required: ["id", "text"],
            properties: {
              id: { type: "string" },
              text: { type: "string" },
            },
          },
        },
        intent: {
          type: "string",
          description:
            "The Assessment's one-sentence description of the work proposed by a positive Decision.",
        },
        reason: { type: "string" },
        unavailableReason: { type: "string" },
        gate: {
          type: "boolean",
          description:
            "The deterministic Gate stopped it before any model was asked.",
        },
        requeueIds: {
          type: "array",
          items: { type: "string" },
          description:
            "Explicit human requeues whose fresh Assessment this Decision answered.",
        },
        ticketId: {
          type: "string",
          description:
            "auto, accepted: the Ticket that was made. Its Mandate says what the work may touch.",
        },
        goalId: {
          type: "string",
          description: "auto, accepted: the Goal that carries the Ticket out.",
        },
        acceptedTicketId: {
          type: "string",
          description:
            "Derived when any Ticket links this Decision, including a candidate a person accepted.",
        },
        candidate: {
          type: "boolean",
          description:
            "True only for a positive Decision that no Ticket has accepted or attached.",
        },
        attachedTicketId: {
          type: "string",
          description:
            "Derived when one of this Decision's source events was explicitly attached to a Ticket.",
        },
        dismissed: {
          type: "boolean",
          description:
            "True when a person dismissed this candidate. The Decision itself remains unchanged.",
        },
        dismissedAt: { type: "string", format: "date-time" },
        dismissalReason: { type: "string" },
        notTakenOn: {
          type: "string",
          description:
            "auto, a positive assessment that was not taken on, and why: thread_limit (one thread is taken on only so often in an hour), quiesced, no_executor or accept_failed.",
        },
        policyVersion: { type: "string" },
        decidedAt: { type: "string", format: "date-time" },
      },
    },
    DecisionAttachRequest: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: {
          type: "string",
          description:
            "The existing Ticket the person explicitly named as the owner of this event.",
        },
        note: {
          type: "string",
          maxLength: 4000,
          description:
            "Optional routing context. It reaches the next worker checkpoint as untrusted data and grants no authority.",
        },
      },
      additionalProperties: false,
    },
    DecisionDismissRequest: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description:
            "Optional person-authored explanation kept with the dismissal.",
        },
      },
      additionalProperties: false,
    },
    DecisionDismissal: {
      type: "object",
      required: ["decision", "reused"],
      properties: {
        decision: { $ref: "#/components/schemas/Decision" },
        reused: {
          type: "boolean",
          description: "True when the candidate was already dismissed.",
        },
      },
    },
  };
}
