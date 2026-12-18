import { hashParameters } from "../security/audit/audit-log.ts";
import type { createAuditLog } from "../security/audit/audit-log.ts";
import type { createPolicyEngine } from "../security/policy/policy-engine.ts";
import {
  REDACTED,
  redactErrorMessage,
  redactRecord,
  redactToolOutput,
  summarizeArgs,
} from "../security/redaction.ts";
import { fenceToolOutput } from "../security/session-policies.ts";
import { limitModelOutput } from "./tool-support.ts";
import type {
  CustomToolDefinition,
  CustomToolResult,
  NormalizedEvent,
} from "../runtime/index.ts";

type Policy = ReturnType<typeof createPolicyEngine>;
type Audit = ReturnType<typeof createAuditLog>;

/** One line: enough to read which service and path a write went to. */
const AUDIT_SUMMARY_MAX_CHARS = 200;

export function wrapCustomTools(
  tools: CustomToolDefinition[],
  options: {
    policy: Policy;
    audit?: Audit;
    toolWatchdogMs?: number;
    onEvent?: (event: NormalizedEvent) => void;
    onStop?: () => void | Promise<void>;
    sessionId?: () => string | undefined;
    /** Whether the audit record of this tool's calls also says, redacted, what the call was. */
    summarizeCall?: (toolName: string) => boolean;
    /** Cap on the text one result adds to the model's context. Omit for callers that need the full result. */
    modelResultLimit?: number;
  }
): CustomToolDefinition[] {
  const limit = options.modelResultLimit;
  return tools.map((tool) => ({
    ...tool,
    execute: async (toolCallId, params, signal) => {
      const started = Date.now();
      const runKey = options.sessionId?.();
      const summary =
        options.audit && options.summarizeCall?.(tool.name)
          ? summarizeArgs(params, AUDIT_SUMMARY_MAX_CHARS)
          : undefined;
      const summaryRedacted = summary?.includes(REDACTED) ?? false;
      const decision = await options.policy.beforeToolCall({
        toolCall: { name: tool.name },
        runKey,
      });
      if (decision.block) {
        await options.audit?.append({
          method: tool.name,
          parameterHash: hashParameters(params),
          summary,
          responseBytes: 0,
          budgetConsumed: 0,
          redactionFired: summaryRedacted,
          sessionId: options.sessionId?.(),
          result: "denied",
          durationMs: Date.now() - started,
        });
        if (await options.policy.shouldStopAfterTurn(runKey)) {
          await options.onStop?.();
        }
        return wrapResult(tool.name, limit, {
          isError: true,
          content: [
            {
              type: "text",
              text: decision.reason ?? "denied",
            },
          ],
          details: {},
        });
      }
      let timer: NodeJS.Timeout | undefined;
      let timedOut = false;
      const watchdogMs = options.toolWatchdogMs;
      // The tool gets its own signal: it follows the runtime's, and the watchdog can abort it. Without
      // this a timed-out tool kept running (and kept its side effects) after the model was told it failed.
      const toolAbort = new AbortController();
      const followParent = () => toolAbort.abort(signal?.reason);
      if (signal?.aborted) followParent();
      else signal?.addEventListener("abort", followParent, { once: true });
      try {
        const executePromise = tool.execute(
          toolCallId,
          params,
          toolAbort.signal
        );
        // A tool that finishes or fails after the watchdog fired must not become an unhandled rejection.
        executePromise.catch(() => {});
        let result: CustomToolResult;
        if (watchdogMs && watchdogMs > 0) {
          const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              timedOut = true;
              const reason = new Error(
                `tool call exceeded watchdog timeout (${watchdogMs}ms)`
              );
              toolAbort.abort(reason);
              options.onEvent?.({
                type: "tool_watchdog_timeout",
                toolCallId,
                toolName: tool.name,
                elapsedMs: watchdogMs,
              });
              reject(reason);
            }, watchdogMs);
          });
          try {
            result = await Promise.race([executePromise, timeoutPromise]);
          } finally {
            if (timer) clearTimeout(timer);
          }
        } else {
          result = await executePromise;
        }
        const wrapped = wrapResult(tool.name, limit, result);
        const text = wrapped.content.map((block) => block.text).join("\n");
        await options.audit?.append({
          method: tool.name,
          parameterHash: hashParameters(params),
          summary: result.auditSummary
            ? redactToolOutput(result.auditSummary).slice(
                0,
                AUDIT_SUMMARY_MAX_CHARS
              )
            : summary,
          responseBytes: Buffer.byteLength(text),
          budgetConsumed: 0,
          redactionFired:
            summaryRedacted ||
            text.includes(REDACTED) ||
            JSON.stringify(wrapped.details).includes(REDACTED),
          sessionId: options.sessionId?.(),
          result: wrapped.isError ? "error" : "ok",
          durationMs: Date.now() - started,
        });
        return wrapped;
      } catch (error) {
        const uncertain =
          timedOut && tool.watchdogFailure
            ? redactToolOutput(tool.watchdogFailure)
            : undefined;
        const message = uncertain ?? redactErrorMessage(error);
        await options.audit?.append({
          method: tool.name,
          parameterHash: hashParameters(params),
          summary: uncertain?.slice(0, AUDIT_SUMMARY_MAX_CHARS) ?? summary,
          responseBytes: 0,
          budgetConsumed: 0,
          redactionFired: summaryRedacted || message.includes(REDACTED),
          sessionId: options.sessionId?.(),
          result: "error",
          durationMs: Date.now() - started,
        });
        return wrapResult(tool.name, limit, {
          isError: true,
          content: [{ type: "text", text: message }],
          details: timedOut ? { watchdogTimeout: true } : {},
        });
      } finally {
        signal?.removeEventListener("abort", followParent);
      }
    },
  }));
}

function wrapResult(
  toolName: string,
  limit: number | undefined,
  result: CustomToolResult
): CustomToolResult {
  return {
    isError: result.isError,
    details: redactRecord(result.details ?? {}),
    content: result.content.map((block) => ({
      type: "text" as const,
      text: fenceToolOutput(
        toolName,
        limit === undefined
          ? redactToolOutput(block.text)
          : limitModelOutput(redactToolOutput(block.text), limit)
      ),
    })),
  };
}
