import { randomUUID } from "node:crypto";
import {
  CONTAINER_RESTART_ACTION_ID,
  CONTAINER_RESTART_METADATA,
  ProviderError,
  type ContainerInfoProvider,
} from "../containers.ts";
import { hashParameters } from "../../security/audit-log.ts";
import type { createAuditLog } from "../../security/audit-log.ts";
import { redactErrorMessage } from "../../security/redaction.ts";
import type { DiagnosisResult } from "../diagnosis/types.ts";
import { verifyRestart, type ProbeHealth } from "./verify.ts";
import { MCP_CLIENT_APPROVAL } from "./types.ts";
import type { ActivityStore } from "../../activity/store.ts";
import type { ActivityGroup, ActivityRecord } from "../../activity/types.ts";
import { idempotencyIndexKey } from "../../activity/types.ts";
import type { ArtifactStore } from "../../activity/artifacts/store.ts";
import type {
  ActionReceipt,
  ActionRequest,
  ActionResult,
  ApprovalRecord,
} from "./types.ts";

const MAX_RECEIPTS = 32;

export type ActionApi = {
  executeApprovedAction(request: ActionRequest): Promise<ActionReceipt>;
  getReceipt(receiptId: string): Promise<ActionReceipt | undefined>;
  listActivity(group?: ActivityGroup): Promise<ActivityRecord[]>;
  getActivity(id: string): Promise<ActivityRecord | undefined>;
  denyActivity(id: string): Promise<boolean>;
};

export function createActionApi(options: {
  now: () => Date;
  provider: ContainerInfoProvider;
  audit?: Audit;
  getDiagnosis?: (runId: string) => Promise<DiagnosisResult | undefined>;
  probe?: ProbeHealth;
  explainVerification?: (facts: string) => Promise<string | undefined>;
  activityStore?: ActivityStore;
  validateInspectionRestart?: (record: ActivityRecord) => Promise<boolean>;
  artifactStore?: ArtifactStore;
  recheckInspection?: (ticketId: string) => Promise<void>;
}): ActionApi {
  const receipts = new Map<string, ActionReceipt>();
  const byIdempotency = new Map<string, string>();
  const inFlight = new Map<string, Promise<ActionReceipt>>();

  async function remember(receipt: ActionReceipt): Promise<ActionReceipt> {
    let stored = receipt;
    if (options.artifactStore && !receipt.artifactId) {
      const artifact = await options.artifactStore.create({
        kind: "operation_receipt",
        title: `Operation receipt: ${receipt.resource.name ?? receipt.resource.id}`,
        runId: receipt.receiptId,
        resource: { kind: receipt.resource.kind, id: receipt.resource.id },
        contentType: "application/json",
        content: JSON.stringify(receipt),
      });
      stored = { ...receipt, artifactId: artifact.artifactId };
    }
    await options.activityStore?.upsertFromReceipt(stored);
    receipts.set(stored.receiptId, stored);
    byIdempotency.set(idempotencyIndexKey(stored), stored.receiptId);
    if (receipts.size > MAX_RECEIPTS) {
      const oldest = receipts.keys().next().value;
      if (oldest) receipts.delete(oldest);
    }
    return stored;
  }

  return {
    async getReceipt(receiptId: string) {
      const live = receipts.get(receiptId);
      if (live) return live;
      const persisted = await options.activityStore?.get(receiptId);
      return persisted?.action ? receiptFromActivity(persisted) : undefined;
    },
    async listActivity(group?: ActivityGroup) {
      return options.activityStore?.list(group) ?? [];
    },
    async getActivity(id: string) {
      return options.activityStore?.get(id);
    },
    async denyActivity(id: string) {
      const pending = await options.activityStore?.findPendingForDiagnosis(id);
      if (pending?.inspectionTicketId) {
        const denied = await executeApprovedAction({
          actionId: pending.actionId,
          resource: pending.resource,
          diagnosisRunId: pending.diagnosisRunId,
          approval: { approved: false },
        });
        if (denied.action.status !== "rejected") return false;
      } else if (!(await options.activityStore?.removePending(id)))
        return false;
      await options.audit
        ?.append({
          method: "activity.approval_denied",
          subjectId: id,
          parameterHash: hashParameters({ id }),
          responseBytes: 0,
          budgetConsumed: 0,
          redactionFired: false,
          result: "denied",
        })
        .catch(() => {});
      return true;
    },
    executeApprovedAction,
  };

  async function executeApprovedAction(
    request: ActionRequest
  ): Promise<ActionReceipt> {
    if (
      request.diagnosisRunId &&
      !request.diagnosisRunId.startsWith("inspection-")
    ) {
      const record = await options.activityStore?.get(request.diagnosisRunId);
      if (record?.inspectionTicketId)
        request = { ...request, diagnosisRunId: record.diagnosisRunId };
    }
    const inspection = request.diagnosisRunId?.startsWith("inspection-");
    const resource = request.resource;
    const start = inspection && request.actionId === "container_start";
    const operation = start ? "container_start" : CONTAINER_RESTART_ACTION_ID;
    const idempotency = inspection
      ? request.diagnosisRunId!
      : request.idempotencyKey?.trim() ||
        `auto:${resource.id}:${CONTAINER_RESTART_ACTION_ID}`;
    const key = idempotencyIndexKey({
      actionId: operation,
      resource,
      idempotencyKey: idempotency,
    });
    const pending = inFlight.get(key);
    if (pending) return pending;
    const existingId = byIdempotency.get(key);
    if (existingId) {
      const existing = receipts.get(existingId);
      if (existing) return existing;
    }

    // Register the promise before the activity lookup can yield to a retry.
    const execution = Promise.resolve()
      .then(executeOnce)
      .finally(() => {
        inFlight.delete(key);
      });
    inFlight.set(key, execution);
    return execution;

    async function executeOnce(): Promise<ActionReceipt> {
      const finishedAt = options.now().toISOString();
      const persisted = await options.activityStore?.getByIdempotency(key);
      if (persisted?.action) {
        const existing = receiptFromActivity(persisted);
        receipts.set(existing.receiptId, existing);
        byIdempotency.set(key, existing.receiptId);
        return existing;
      }

      const capability = {
        id: operation,
        ...CONTAINER_RESTART_METADATA,
      } as const;
      const approval: ApprovalRecord = {
        required: true,
        approved: request.approval?.approved === true,
        approvedAt: request.approval?.approvedAt,
        source:
          request.approval?.approved !== true
            ? "missing"
            : request.approval.client === MCP_CLIENT_APPROVAL
              ? "mcp_client"
              : "on_device",
        capability,
      };

      const waiting = request.diagnosisRunId
        ? await options.activityStore?.findPendingForDiagnosis(
            request.diagnosisRunId
          )
        : undefined;
      if (
        (request.diagnosisRunId &&
          (!waiting || waiting.resource.id !== resource.id)) ||
        (inspection &&
          (!waiting?.inspectionTicketId ||
            waiting.actionId !== operation ||
            request.actionId !== operation ||
            (resource.instanceId &&
              waiting.resource.instanceId !== resource.instanceId) ||
            (approval.approved &&
              !(await options
                .validateInspectionRestart?.(waiting)
                .catch(() => false)))))
      ) {
        return receipt({
          resource,
          diagnosisRunId: request.diagnosisRunId,
          approval,
          idempotencyKey: idempotency,
          action: {
            status: "rejected",
            finishedAt,
            summary: "Check the current diagnosis before requesting a repair.",
          },
          error: inspection ? "inspection_changed" : "diagnosis_changed",
        });
      }
      const receiptId = waiting?.id ?? randomUUID();

      if (request.actionId && request.actionId !== operation) {
        return await remember(
          receipt({
            receiptId,
            resource,
            diagnosisRunId: request.diagnosisRunId,
            approval,
            idempotencyKey: idempotency,
            action: {
              status: "rejected",
              finishedAt,
              summary: `Unsupported action: ${request.actionId}`,
            },
            error: "unsupported_action",
          })
        );
      }

      if (capability.approval === "required" && !approval.approved) {
        return await remember(
          receipt({
            receiptId,
            resource,
            diagnosisRunId: request.diagnosisRunId,
            approval,
            idempotencyKey: idempotency,
            action: {
              status: "rejected",
              finishedAt,
              summary: operation + " was not approved on device.",
            },
            error: "approval_required",
          })
        );
      }

      const perform = start
        ? options.provider.startContainer
        : options.provider.restartContainer;
      if (!perform) {
        return await remember(
          receipt({
            receiptId,
            resource,
            diagnosisRunId: request.diagnosisRunId,
            approval,
            idempotencyKey: idempotency,
            action: {
              status: "failed",
              finishedAt,
              summary: "Container provider does not implement restart.",
            },
            error: "restart_unsupported",
          })
        );
      }

      const startedAt = options.now().toISOString();
      const reservation = receipt({
        receiptId,
        resource,
        diagnosisRunId: request.diagnosisRunId,
        approval,
        idempotencyKey: idempotency,
        action: {
          status: "failed",
          startedAt,
          finishedAt: startedAt,
          outcomeUncertain: true,
          summary:
            "Operation outcome unknown. Check the container before taking further action.",
        },
      });
      try {
        await options.activityStore?.upsertFromReceipt(reservation);
      } catch {
        return {
          ...reservation,
          action: {
            status: "failed",
            finishedAt: startedAt,
            summary: "Could not save the operation. No write was attempted.",
          },
          error: "reservation_failed",
        };
      }
      let action: ActionResult;
      try {
        await perform.call(options.provider, resource.id);
        action = {
          status: "succeeded",
          startedAt,
          finishedAt: options.now().toISOString(),
          summary: `${start ? "Started" : "Restarted"} ${resource.name ?? resource.id}.`,
        };
      } catch (error) {
        const unavailable =
          error instanceof ProviderError && error.code === "UNREACHABLE";
        action = {
          status: unavailable ? "provider_unavailable" : "failed",
          startedAt,
          finishedAt: options.now().toISOString(),
          summary: redactErrorMessage(error),
        };
        const failed = receipt({
          receiptId,
          resource,
          diagnosisRunId: request.diagnosisRunId,
          approval,
          idempotencyKey: idempotency,
          action,
          error: action.summary,
        });
        await auditWrite(options.audit, failed);
        return await remember(failed);
      }

      const verification = await verifyRestart({
        provider: options.provider,
        resource,
        now: options.now,
        probe: options.probe,
      });
      let tokenUsed = false;
      if (options.explainVerification) {
        try {
          const facts = JSON.stringify({
            action: { status: action.status, summary: action.summary },
            verification: {
              status: verification.status,
              checks: verification.checks,
            },
          });
          const explanation = await options.explainVerification(facts);
          if (explanation) {
            verification.explanation = explanation;
            tokenUsed = true;
          }
        } catch {
          // Receipt stays deterministic if explanation fails.
        }
      }

      const done = receipt({
        receiptId,
        resource,
        diagnosisRunId: request.diagnosisRunId,
        approval,
        idempotencyKey: idempotency,
        action,
        verification,
        tokenUsed,
      });
      await auditWrite(options.audit, done);
      const stored = await remember(done);
      if (waiting?.inspectionTicketId)
        await options
          .recheckInspection?.(waiting.inspectionTicketId)
          .catch(() => {});
      return stored;
    }
  }
}

function receipt(input: {
  receiptId?: string;
  resource: ActionReceipt["resource"];
  diagnosisRunId?: string;
  approval: ApprovalRecord;
  idempotencyKey: string;
  action: ActionResult;
  verification?: ActionReceipt["verification"];
  tokenUsed?: boolean;
  error?: string;
}): ActionReceipt {
  return {
    receiptId: input.receiptId ?? randomUUID(),
    actionId: input.approval.capability.id,
    resource: input.resource,
    diagnosisRunId: input.diagnosisRunId,
    approval: input.approval,
    action: input.action,
    verification: input.verification ?? {
      status: input.action.status === "rejected" ? "skipped" : "unavailable",
      checks: [],
    },
    idempotencyKey: input.idempotencyKey,
    tokenUsed: input.tokenUsed ?? false,
    error: input.error,
  };
}

function receiptFromActivity(activity: ActivityRecord): ActionReceipt {
  if (
    !activity.receiptId ||
    !activity.approval ||
    !activity.action ||
    !activity.verification
  ) {
    throw new Error("activity is not a restart receipt");
  }
  return {
    receiptId: activity.receiptId,
    actionId: activity.approval.capability.id,
    resource: activity.resource,
    diagnosisRunId: activity.diagnosisRunId,
    artifactId: activity.artifactId,
    approval: activity.approval,
    action: activity.action,
    verification: activity.verification,
    idempotencyKey: activity.idempotencyKey,
    tokenUsed: false,
  };
}

type Audit = ReturnType<typeof createAuditLog>;

async function auditWrite(
  audit: Audit | undefined,
  receipt: ActionReceipt
): Promise<void> {
  await audit
    ?.append({
      method: receipt.actionId,
      parameterHash: hashParameters({
        id: receipt.resource.id,
        approved: receipt.approval.approved,
      }),
      responseBytes: JSON.stringify(receipt.verification).length,
      budgetConsumed: 1,
      redactionFired: false,
      result: receipt.action.status === "succeeded" ? "ok" : "error",
    })
    .catch(() => {});
}
