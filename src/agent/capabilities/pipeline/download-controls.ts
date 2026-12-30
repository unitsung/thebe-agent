import type { ArtifactStore } from "../../activity/artifacts/store.ts";
import {
  DownloadControlError,
  dispatchDownloadOperation,
  downloadOperation,
  isDownloadControl,
  readDownloadOperation,
  type DownloadOperation,
} from "./download-operations.ts";
import type { DownloadProvider } from "./interface.ts";
import type {
  CustomToolResult,
  PermissionHandler,
  PermissionRequest,
} from "../../runtime/interface.ts";
import { hashParameters } from "../../security/audit-log.ts";
import { summarizeArgs } from "../../security/redaction.ts";
import { asObject, textResult } from "../../tools/tool-args.ts";
import {
  DownloadReferenceError,
  type createDownloadReferences,
} from "./download-references.ts";

type Approval = { call: string; target: string };
type Submission = {
  expiresAt: number;
  fingerprint: string;
  result: Promise<CustomToolResult>;
};

function failure(error: unknown) {
  const safe =
    error instanceof DownloadControlError ||
    error instanceof DownloadReferenceError
      ? error
      : new DownloadReferenceError("download_unavailable");
  return { code: safe.code, message: safe.message };
}

export function createDownloadControls(
  provider: DownloadProvider,
  references: ReturnType<typeof createDownloadReferences>,
  now: () => Date,
  artifacts?: ArtifactStore
) {
  // Session handles can be recreated while their references remain valid.
  const submissions = new Map<string, Submission>();
  return (sessionId: string) => {
    const refs = references(sessionId);
    const approvals = new Map<string, Approval>();
    const previews = new WeakMap<PermissionRequest, Approval>();

    function submission(operation: DownloadOperation) {
      const { action, deleteFiles, idempotencyKey } = operation;
      const fingerprint = hashParameters({
        action,
        deleteFiles,
        refs: operation.refs.toSorted(),
      });
      const key = hashParameters({
        sessionId,
        ...(idempotencyKey ? { idempotencyKey } : { fingerprint }),
      });
      const time = now().getTime();
      for (const [id, entry] of submissions) {
        if (entry.expiresAt <= time) submissions.delete(id);
      }
      const previous = submissions.get(key);
      const expiresAt = Math.min(
        ...operation.refs.map((ref) => {
          const target = refs.resolve(ref, !!previous);
          if (!target) throw new DownloadReferenceError();
          return target.expiresAt;
        })
      );
      if (previous && previous.fingerprint !== fingerprint)
        throw new DownloadControlError(
          "idempotency_conflict",
          "That idempotency key belongs to another download request."
        );
      if (!previous && submissions.size >= 10_000)
        throw new DownloadControlError(
          "download_busy",
          "Too many active download controls. Check the queue later."
        );
      return { key, fingerprint, expiresAt, previous };
    }

    function guard(handler: PermissionHandler): PermissionHandler {
      return {
        async preflight(request) {
          if (!isDownloadControl(request.toolName))
            return (await handler.preflight?.(request)) ?? "ask";
          request.oneShot = true;
          const decision = await handler.preflight?.(request);
          if (decision !== "ask") return "deny";
          try {
            const args = asObject(request.args);
            const call = hashParameters([request.toolName, args]);
            const operation = downloadOperation(request.toolName, args);
            // A matching submission can only return the first call's result.
            if (submission(operation).previous) return "allow";
            const { preview, fingerprint } = await readDownloadOperation(
              refs,
              operation
            );
            request.risk = preview.irreversible ? "high" : "standard";
            request.argsSummary = summarizeArgs(preview, 8192);
            // A truncated preview could omit a target or its irreversible impact.
            if (request.argsSummary.length > 8192)
              throw new DownloadControlError(
                "invalid_args",
                "The approval is too long. Request fewer tasks."
              );
            previews.set(request, { call, target: fingerprint });
            return "ask";
          } catch (error) {
            request.denialReason = JSON.stringify(failure(error));
            return "deny";
          }
        },
        async request(request) {
          if (!isDownloadControl(request.toolName))
            return handler.request(request);
          const expected = previews.get(request);
          previews.delete(request);
          if (
            !expected ||
            hashParameters([request.toolName, request.args]) !== expected.call
          )
            return "deny";
          const decision = await handler.request({ ...request, oneShot: true });
          if (decision === "allow") approvals.set(request.toolCallId, expected);
          return decision;
        },
      };
    }

    async function execute(
      name: DownloadOperation["name"],
      callId: string,
      args: Record<string, unknown>,
      signal?: AbortSignal
    ) {
      const approved = approvals.get(callId);
      approvals.delete(callId);
      const operation = downloadOperation(name, args);
      const { key, fingerprint, expiresAt, previous } = submission(operation);
      if (previous) return previous.result;
      if (!approved || approved.call !== hashParameters([name, args]))
        throw new DownloadControlError(
          "approval_required",
          "This download request needs a fresh approval."
        );
      // A rejected read precedes dispatch. Once sent, even a timeout produces a retained receipt.
      const result: Promise<CustomToolResult> = dispatchDownloadOperation(
        provider,
        refs,
        operation,
        approved.target,
        { signal }
      )
        .catch((error) => {
          if (submissions.get(key)?.result === result) submissions.delete(key);
          throw error;
        })
        .then((receipt) => record(operation, receipt));
      submissions.set(key, { fingerprint, expiresAt, result });
      return result;
    }

    async function record(
      operation: DownloadOperation,
      receipt: Awaited<ReturnType<typeof dispatchDownloadOperation>>
    ) {
      const artifact = await artifacts
        ?.create({
          kind: "operation_receipt",
          title: operation.name,
          sessionId,
          content: JSON.stringify(receipt),
          contentType: "application/json",
        })
        .catch(() => undefined);
      return {
        ...textResult({ ...receipt, artifactId: artifact?.artifactId }),
        isError: !receipt.verified,
        auditSummary: summarizeArgs({
          status: receipt.status,
          verified: receipt.verified,
          deleteFiles: receipt.deleteFiles,
          artifactId: artifact?.artifactId,
          refs: operation.refs,
        }),
      };
    }
    return { guard, execute };
  };
}

export type SessionDownloadControls = ReturnType<
  ReturnType<typeof createDownloadControls>
>;
