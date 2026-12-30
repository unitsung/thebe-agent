import { HOMELAB_CAPABILITY_CATEGORIES } from "../../../../agent/extensions/mcp.ts";
/**
 * Where an Activity item stands for the person, derived on every read and never stored. `person` needs
 * them now (`reason` approval: a write waits for their yes; stalled: Watchdog exhausted its bounded
 * self-help; failed: it did not finish in the last 24 hours), `working` is queued or running, `idle`
 * is a plain pause, `ended` is history. The stages never
 * overlap and cover every item; `GET /v1/activity?stage=person` is the list Home counts.
 */
const ACTIVITY_STAGE_PROPERTIES = {
  stage: { type: "string", enum: ["person", "working", "idle", "ended"] },
  reason: {
    type: "string",
    enum: ["approval", "failed", "blocked", "answer", "review", "stalled"],
  },
} as const;

export function activitySchemas() {
  return {
    HomelabCapability: {
      type: "object",
      required: [
        "id",
        "name",
        "description",
        "inputSchema",
        "category",
        "permission",
        "source",
      ],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        inputSchema: { type: "object", additionalProperties: true },
        category: {
          type: "string",
          enum: [...HOMELAB_CAPABILITY_CATEGORIES],
        },
        permission: { type: "string", enum: ["read", "confirm", "admin"] },
        effect: { type: "string", enum: ["read", "write"] },
        risk: { type: "string", enum: ["low", "disruptive"] },
        approval: { type: "string", enum: ["none", "required"] },
        service: { type: "string" },
        source: { type: "string", enum: ["core", "external"] },
        serverName: { type: "string" },
        resourceKinds: { type: "array", items: { type: "string" } },
        execution: {
          type: "string",
          enum: ["direct", "agent", "goal", "either"],
        },
        background: { type: "boolean" },
        destructive: { type: "boolean" },
        outputKind: { type: "string" },
      },
    },
    CapabilityList: {
      type: "object",
      required: ["capabilities"],
      properties: {
        capabilities: {
          type: "array",
          items: { $ref: "#/components/schemas/HomelabCapability" },
        },
      },
    },
    CapabilityInvokeRequest: {
      type: "object",
      properties: {
        arguments: { type: "object", additionalProperties: true },
        mode: { type: "string", enum: ["direct", "background"] },
        resource: { type: "object", additionalProperties: true },
      },
    },
    CapabilityInvokeResult: {
      type: "object",
      required: ["type"],
      properties: {
        type: { type: "string", enum: ["result", "run"] },
        result: { description: "Direct invoke payload", nullable: true },
        runId: { type: "string" },
        artifactId: {
          type: "string",
          description:
            "Report Artifact created from a direct capability result",
        },
      },
    },
    CapabilityRun: {
      type: "object",
      required: ["runId", "capabilityId", "status", "createdAt"],
      properties: {
        runId: { type: "string" },
        capabilityId: { type: "string" },
        status: {
          type: "string",
          enum: ["queued", "running", "succeeded", "failed", "interrupted"],
        },
        artifactId: { type: "string" },
        createdAt: { type: "string" },
        updatedAt: { type: "string" },
        outcomeUncertain: { type: "boolean" },
        finishedAt: { type: "string" },
        recovery: { type: "string", enum: ["restored", "interrupted"] },
        resource: { type: "object", additionalProperties: true },
        result: { description: "Direct invoke payload", nullable: true },
        error: { type: "string" },
      },
    },
    CapabilityRunList: {
      type: "object",
      required: ["runs"],
      properties: {
        runs: {
          type: "array",
          items: { $ref: "#/components/schemas/CapabilityRun" },
        },
      },
    },
    DiagnosisResult: {
      type: "object",
      required: [
        "runId",
        "actionId",
        "status",
        "resource",
        "observations",
        "diagnosis",
        "recommendations",
        "technicalDetails",
      ],
      properties: {
        runId: { type: "string" },
        artifactId: { type: "string" },
        actionId: { type: "string", enum: ["container_diagnose"] },
        status: {
          type: "string",
          enum: [
            "completed",
            "failed",
            "provider_unavailable",
            "insufficient_data",
          ],
        },
        resource: { type: "object", additionalProperties: true },
        observations: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
        diagnosis: { type: "object", additionalProperties: true },
        recommendations: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
        technicalDetails: { type: "object", additionalProperties: true },
        error: { type: "string" },
        sessionId: { type: "string" },
        approvalId: { type: "string" },
      },
    },
    ActionRequest: {
      type: "object",
      required: ["actionId", "resource"],
      properties: {
        actionId: {
          type: "string",
          enum: ["container_restart", "container_start"],
        },
        resource: { $ref: "#/components/schemas/ResourceRef" },
        diagnosisRunId: { type: "string" },
        idempotencyKey: { type: "string" },
        approval: {
          type: "object",
          required: ["approved"],
          properties: {
            approved: { type: "boolean" },
            approvedAt: { type: "string" },
            client: { type: "string" },
          },
        },
      },
    },
    ActionReceipt: {
      type: "object",
      required: [
        "receiptId",
        "actionId",
        "resource",
        "approval",
        "action",
        "verification",
        "idempotencyKey",
        "tokenUsed",
      ],
      properties: {
        receiptId: { type: "string" },
        artifactId: { type: "string" },
        actionId: {
          type: "string",
          enum: ["container_restart", "container_start"],
        },
        resource: { $ref: "#/components/schemas/ResourceRef" },
        diagnosisRunId: { type: "string" },
        approval: { type: "object", additionalProperties: true },
        action: { type: "object", additionalProperties: true },
        verification: { type: "object", additionalProperties: true },
        idempotencyKey: { type: "string" },
        tokenUsed: { type: "boolean" },
        error: { type: "string" },
      },
    },
    ResourceRef: {
      type: "object",
      required: ["kind", "id", "provider"],
      properties: {
        kind: { type: "string", enum: ["container"] },
        id: { type: "string" },
        name: { type: "string" },
        provider: {
          type: "string",
          enum: ["arcane", "portainer", "docker", "unknown"],
        },
        instanceId: { type: "string" },
        environmentId: { type: "string" },
        endpointId: { type: "integer" },
        image: { type: "string" },
        labels: {
          type: "object",
          additionalProperties: { type: "string" },
        },
      },
    },
    ActivityRecord: {
      type: "object",
      required: [
        "id",
        "kind",
        "actionId",
        "resource",
        "status",
        "group",
        "summary",
        "createdAt",
        "updatedAt",
        "idempotencyKey",
      ],
      properties: {
        id: { type: "string" },
        kind: {
          type: "string",
          enum: ["container_restart", "container_start", "container_diagnose"],
        },
        actionId: {
          type: "string",
          enum: ["container_restart", "container_start", "container_diagnose"],
        },
        resource: { $ref: "#/components/schemas/ResourceRef" },
        status: {
          type: "string",
          enum: [
            "pending",
            "succeeded",
            "failed",
            "rejected",
            "provider_unavailable",
            "verification_failed",
            "completed",
            "insufficient_data",
          ],
        },
        group: {
          type: "string",
          enum: ["needs_approval", "running", "recent"],
        },
        summary: { type: "string" },
        createdAt: { type: "string" },
        updatedAt: { type: "string" },
        diagnosisRunId: { type: "string" },
        receiptId: { type: "string" },
        artifactId: { type: "string" },
        idempotencyKey: { type: "string" },
        approval: { type: "object", additionalProperties: true },
        action: { type: "object", additionalProperties: true },
        verification: { type: "object", additionalProperties: true },
        diagnosis: { type: "object", additionalProperties: true },
        observations: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
        recommendations: {
          type: "array",
          items: { type: "object", additionalProperties: true },
        },
      },
    },
    ActivityApprovalItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "approval"],
      properties: {
        type: { type: "string", enum: ["approval"] },
        id: { type: "string" },
        group: { type: "string", enum: ["needs_approval"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        approval: { $ref: "#/components/schemas/ActivityRecord" },
      },
    },
    ActivityReceiptItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "receipt"],
      properties: {
        type: { type: "string", enum: ["receipt"] },
        id: { type: "string" },
        group: { type: "string", enum: ["running", "recent"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        receipt: { $ref: "#/components/schemas/ActivityRecord" },
      },
    },
    ActivityDiagnosisItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "diagnosis"],
      properties: {
        type: { type: "string", enum: ["diagnosis"] },
        id: { type: "string" },
        group: { type: "string", enum: ["recent"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        diagnosis: { $ref: "#/components/schemas/ActivityRecord" },
      },
    },
    ActivityGoalItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "goal"],
      properties: {
        type: { type: "string", enum: ["goal"] },
        id: { type: "string" },
        group: { type: "string", enum: ["running", "recent"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        goal: { $ref: "#/components/schemas/ProductGoal" },
      },
    },
    ActivityRunItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "run"],
      properties: {
        type: { type: "string", enum: ["run"] },
        id: { type: "string" },
        group: { type: "string", enum: ["running", "recent"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        run: { $ref: "#/components/schemas/CapabilityRun" },
      },
    },
    ActivityWorkerItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "worker"],
      properties: {
        type: { type: "string", enum: ["worker"] },
        id: { type: "string" },
        group: { type: "string", enum: ["running", "recent"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        worker: { $ref: "#/components/schemas/ProductWorker" },
      },
    },
    ActivityBackgroundTaskItem: {
      type: "object",
      required: ["type", "id", "group", "updatedAt", "task"],
      properties: {
        type: { type: "string", enum: ["background_task"] },
        id: { type: "string" },
        group: { type: "string", enum: ["running", "recent"] },
        updatedAt: { type: "string" },
        ...ACTIVITY_STAGE_PROPERTIES,
        task: { $ref: "#/components/schemas/ProductBackgroundTask" },
      },
    },
    ActivityItem: {
      oneOf: [
        { $ref: "#/components/schemas/ActivityApprovalItem" },
        { $ref: "#/components/schemas/ActivityReceiptItem" },
        { $ref: "#/components/schemas/ActivityDiagnosisItem" },
        { $ref: "#/components/schemas/ActivityGoalItem" },
        { $ref: "#/components/schemas/ActivityRunItem" },
        { $ref: "#/components/schemas/ActivityWorkerItem" },
        { $ref: "#/components/schemas/ActivityBackgroundTaskItem" },
      ],
    },
    ActivityList: {
      type: "object",
      required: ["items"],
      properties: {
        items: {
          type: "array",
          items: { $ref: "#/components/schemas/ActivityItem" },
        },
        nextCursor: { type: "string" },
      },
    },
  };
}
