import {
  isAssistantSession,
  isIndependentChat,
  MAIN_SESSION_ID,
} from "./main-session/identity.ts";
import {
  asPromptInput,
  type NormalizedEvent,
  type PromptInput,
  type RuntimeSession,
} from "../runtime/index.ts";
import {
  httpError,
  type ThebePromptOptions,
  type ThebePromptResult,
} from "../types.ts";
import type { CreateThebeAgentOptions } from "../interface.ts";
import { hashParameters, type createAuditLog } from "../security/audit-log.ts";
import type { createPolicyEngine } from "../security/policy-engine.ts";
import type { PermissionControl } from "../security/permission-control.ts";
import { redactErrorMessage } from "../security/redaction.ts";
import {
  createStreamGuard,
  type StreamGuardTimeoutKind,
} from "../security/stream-guard.ts";
import type { createTokenUsage } from "../observability/usage/tokens.ts";
import type { createDownloadReferences } from "../capabilities/pipeline/download-references.ts";
import type { createListingCards } from "../capabilities/inspections/listing-cards.ts";
import { InspectionTurn } from "../capabilities/inspections/turn.ts";
import { isPromptContext, promptEvidence } from "./prompt-context.ts";
import type { SessionState, OpenedSession } from "./sessions/state.ts";
import type { SessionRegistry } from "./sessions/registry.ts";
import type { EventLog } from "./event-log.ts";
import type { AutoSummary } from "./auto-summary.ts";

export function createPromptTurns() {
  return {
    interactiveTurns: new Map<
      string,
      Pick<ThebePromptOptions, "signal" | "onPermissionPending"> & {
        intent?: string;
      }
    >(),
    inspectionTurns: new Map<string, InspectionTurn>(),
    planOwners: new Map<string, ThebePromptOptions["writePlanOwner"]>(),
    legacyLists: new Set<string>(),
  };
}

type PromptDependencies = {
  options: Pick<CreateThebeAgentOptions, "ttfbMs" | "idleMs" | "watchdogMs">;
  turns: ReturnType<typeof createPromptTurns>;
  state: SessionState;
  registry: Pick<SessionRegistry, "openSession">;
  permissions: Pick<
    PermissionControl,
    "rejectPendingFor" | "nonInteractiveRuns"
  >;
  policy: Pick<ReturnType<typeof createPolicyEngine>, "beginRun" | "endRun">;
  audit?: ReturnType<typeof createAuditLog>;
  tokenUsage: ReturnType<typeof createTokenUsage>;
  autoSummary: AutoSummary;
  eventLog: EventLog;
  listingCards: ReturnType<typeof createListingCards>;
  downloadReferences?: ReturnType<typeof createDownloadReferences>;
  resourcesNeedingReload: Set<string>;
  checkNotQuiesced(): void;
};

export function createPromptRunner(dependencies: PromptDependencies) {
  const {
    options,
    turns,
    state,
    registry,
    permissions,
    policy,
    audit,
    tokenUsage,
    autoSummary,
    eventLog,
    listingCards,
    downloadReferences,
    resourcesNeedingReload,
    checkNotQuiesced,
  } = dependencies;
  const { interactiveTurns, inspectionTurns, planOwners, legacyLists } = turns;

  async function interruptSession(opened: OpenedSession): Promise<void> {
    const id = opened.meta.thebeSessionId;
    state.abortRequested.add(id);
    permissions.rejectPendingFor(id);
    await opened.session.abort();
    // A resumed handle may have no listeners. Record the interruption exactly once.
    if (eventLog.sessionLog(id).events.at(-1)?.type !== "interrupted") {
      eventLog.appendEvent(id, { type: "interrupted" });
    }
  }

  async function runPrompt(
    input: string | PromptInput,
    promptOptions: ThebePromptOptions & { expectedTurn?: string } = {}
  ): Promise<ThebePromptResult> {
    checkNotQuiesced();
    const mode = promptOptions.mode ?? "prompt";
    const { signal, onPermissionPending } = promptOptions;
    signal?.throwIfAborted();
    const { context } = promptOptions;
    if (
      context !== undefined &&
      (mode !== "prompt" || !isPromptContext(context))
    )
      throw httpError(400, "Invalid prompt context.", "invalid_body");
    const lockId = promptOptions.thebeSessionId;
    const sessionRunning = () =>
      httpError(
        409,
        "session is streaming; use steer or followUp",
        "session_running"
      );
    let lockedId: string | undefined;
    let markedNonInteractiveId: string | undefined;
    const acquirePromptLock = (id: string) => {
      if (state.streaming.has(id) || state.promptLocks.has(id))
        throw sessionRunning();
      state.promptLocks.add(id);
      lockedId = id;
    };
    if (lockId && mode === "prompt") acquirePromptLock(lockId);
    try {
      const opened = await registry.openSession(promptOptions.thebeSessionId);
      const sid = opened.meta.thebeSessionId;
      function verifyTarget() {
        if (!promptOptions.expectedTurn) return;
        const current = state.chatTurns.status(sid);
        if (
          current?.turnId !== promptOptions.expectedTurn ||
          current.stopping ||
          !state.streaming.has(sid)
        )
          throw httpError(409, "Conversation turn changed", "turn_changed");
      }
      verifyTarget();
      const queueOnly =
        (mode === "steer" || mode === "followUp") && state.streaming.has(sid);
      if (!queueOnly) {
        if (!lockedId) acquirePromptLock(sid);
        autoSummary.cancel(sid);
        if (
          promptOptions.nonInteractive &&
          !permissions.nonInteractiveRuns.has(sid)
        ) {
          permissions.nonInteractiveRuns.add(sid);
          markedNonInteractiveId = sid;
        }
      }
      if (!queueOnly && resourcesNeedingReload.has(sid)) {
        await opened.session.reloadResources?.();
        resourcesNeedingReload.delete(sid);
      }
      const evidence = context
        ? await promptEvidence(context, downloadReferences?.(sid))
        : undefined;
      // This run's events come from this session's own log. The shared `lastEvents` buffer is
      // kept for the control-plane view, but a prompt result built from it picked up whatever
      // another session emitted in the meantime.
      const runEvents: NormalizedEvent[] = [];
      const captureRunEvent = (event: NormalizedEvent) =>
        void runEvents.push(event);
      if (!queueOnly) {
        policy.beginRun(sid);
        eventLog.lastEvents.length = 0;
        eventLog.sessionLog(sid).listeners.add(captureRunEvent);
      }
      const body = asPromptInput(input);
      if (queueOnly && (body.files?.length ?? 0) > 0) {
        throw httpError(
          409,
          "attachments cannot be queued while streaming; wait for the turn to finish",
          "session_running"
        );
      }
      const promptText = body.text.trim();
      opened.meta = await state.updateMeta(sid, (current) => {
        const next = {
          ...current,
          messageCount: (current.messageCount ?? 0) + 1,
        };
        if (!next.title && promptText) next.title = promptText.slice(0, 80);
        if (!next.firstMessage && promptText)
          next.firstMessage = promptText.slice(0, 100);
        return state.stamp(next);
      });
      if (queueOnly) {
        verifyTarget();
        inspectionTurns.delete(sid);
        // A queued follow-up changes intent while this run can still dispatch tools.
        const turn = interactiveTurns.get(sid);
        if (turn) turn.intent = undefined;
        if (mode === "steer") await opened.session.steer(body.text);
        else await opened.session.followUp(body.text);
        return promptResult(
          opened.session,
          eventLog.sessionLog(sid).events,
          sid
        );
      }
      // Queued follow-ups share this run. Never charge a restored transcript as new work.
      const before = await tokenUsage.baseline(opened.session);
      const guard = createStreamGuard({
        ttfbMs: options.ttfbMs,
        idleMs: options.idleMs,
        watchdogMs: options.watchdogMs,
        abort: () => {
          // An interrupted runtime may itself be waiting on a Core approval.
          permissions.rejectPendingFor(sid);
          return opened.session.abort();
        },
        onEvent: (kind) =>
          void audit
            ?.append({
              method: `streamguard.${kind}`,
              parameterHash: hashParameters({}),
              responseBytes: 0,
              budgetConsumed: 0,
              redactionFired: false,
            })
            .catch(() => {}),
      });
      const unsub = opened.session.subscribe((event) => {
        // Pi may end a cancelled request normally. Only publish the timeout as terminal.
        if (
          guard.timeoutKind() &&
          ["session_end", "interrupted", "error"].includes(event.type)
        ) {
          guard.notifyAgentEnd();
          return;
        }
        if (
          event.type === "tool_watchdog_timeout" ||
          (event.type === "tool_end" && event.isError) ||
          ((event.type === "tool_start" || event.type === "tool_end") &&
            !["container_list", "download_list"].includes(event.toolName))
        )
          inspectionTurns.get(sid)?.clear();
        if (event.type === "tool_end") listingCards.complete(sid, event);
        const logged =
          sid === MAIN_SESSION_ID && promptOptions.nonInteractive
            ? { ...event, background: true }
            : event;
        eventLog.appendEvent(sid, logged);
        if (
          [
            "text_delta",
            "thinking_delta",
            "tool_start",
            "tool_update",
            "tool_end",
            "compaction_start",
            "compaction_end",
          ].includes(event.type)
        )
          guard.noteContent();
        if (["session_end", "error", "interrupted"].includes(event.type))
          guard.notifyAgentEnd();
      });
      state.streaming.add(sid);
      inspectionTurns.set(sid, new InspectionTurn());
      planOwners.set(sid, promptOptions.writePlanOwner);
      if (promptOptions.listingCards) listingCards.begin(sid);
      // HTTP callers without listing support render the legacy list directly.
      if (promptOptions.listingCards === false) legacyLists.add(sid);
      guard.beginRun();
      guard.armTtfb();
      const cancel = () => void interruptSession(opened).catch(() => {});
      signal?.addEventListener("abort", cancel, { once: true });
      const finishChat =
        !promptOptions.nonInteractive &&
        (sid === MAIN_SESSION_ID || isIndependentChat(sid))
          ? state.chatTurns.begin(
              sid,
              promptOptions.chatRequestId,
              async (command, text) => {
                checkNotQuiesced();
                if (command === "interrupt") return interruptSession(opened);
                await runPrompt(text, {
                  thebeSessionId: sid,
                  mode: command,
                  expectedTurn: state.chatTurns.status(sid)!.turnId,
                });
              }
            )
          : undefined;
      interactiveTurns.set(sid, {
        signal,
        onPermissionPending,
        intent: promptText,
      });
      try {
        signal?.throwIfAborted();
        if (mode === "steer") await opened.session.steer(body.text);
        else if (mode === "followUp") await opened.session.followUp(body.text);
        else
          await opened.session.prompt(
            evidence ? { ...body, text: body.text + "\n\n" + evidence } : body
          );
        const timeout = guard.timeoutKind();
        if (timeout) throw streamTimeout(timeout);
        // A browsing summary is a separate paid model call, unrelated to context compaction.
        if (mode === "prompt" && !isAssistantSession(sid))
          autoSummary.schedule(sid);
        return promptResult(opened.session, runEvents, sid);
      } catch (cause) {
        const timeout = guard.timeoutKind();
        const error = timeout ? streamTimeout(timeout) : cause;
        const message = redactErrorMessage(error);
        if (!state.abortRequested.delete(sid))
          eventLog.appendEvent(sid, { type: "error", message });
        else if (promptOptions.chatRequestId)
          throw httpError(409, "Turn interrupted", "turn_interrupted");
        if (error instanceof Error && error.message === message) throw error;
        throw new Error(message);
      } finally {
        finishChat?.();
        signal?.removeEventListener("abort", cancel);
        state.abortRequested.delete(sid);
        interactiveTurns.delete(sid);
        state.streaming.delete(sid);
        inspectionTurns.delete(sid);
        planOwners.delete(sid);
        listingCards.end(sid);
        legacyLists.delete(sid);
        unsub();
        guard.dispose();
        policy.endRun(sid);
        eventLog.sessionLog(sid).listeners.delete(captureRunEvent);
        if (before)
          await tokenUsage.record(opened.session, before, { sessionId: sid });
      }
    } finally {
      if (markedNonInteractiveId) {
        permissions.nonInteractiveRuns.delete(markedNonInteractiveId);
      }
      if (lockedId) {
        state.promptLocks.delete(lockedId);
      }
    }
  }

  return { interruptSession, runPrompt };
}

function streamTimeout(kind: StreamGuardTimeoutKind) {
  return httpError(
    504,
    kind === "ttfb_timeout"
      ? "Timed out waiting for the first response. Check the selected model and its provider."
      : "The session stopped responding. Check tool receipts before resubmitting any actions.",
    kind
  );
}

function promptResult(
  session: RuntimeSession,
  events: NormalizedEvent[],
  thebeSessionId: string
): ThebePromptResult {
  return {
    text: session.lastAssistantText(),
    tools: session
      .messages()
      .filter((message) => message.role === "tool")
      .map((message) => message.toolName)
      .filter((name): name is string => Boolean(name)),
    events: events.slice(),
    thebeSessionId,
  };
}
