import {
  toProductWorker,
  type CapabilityRun,
  type NormalizedEvent,
  type ThebeAgent,
} from "../../../agent/index.ts";
import { json } from "../http-helpers.ts";
import type { TicketExecutionLog } from "../../../agent/orchestration/tickets/helpers.ts";

export const APPROVAL_EVENT_POLL_MS = 1_000;
const SSE_HEARTBEAT_MS = 15_000;
export const APPROVAL_EVENT_HEARTBEAT_MS = SSE_HEARTBEAT_MS;
export const MAX_APPROVAL_EVENT_STREAMS = 32;
const MAX_QUEUED_APPROVAL_EVENTS = 128;

export const SSE_HEADERS = {
  "content-type": "text/event-stream",
  "cache-control": "no-cache",
  connection: "keep-alive",
  "x-accel-buffering": "no",
} as const;

let maxApprovalEventStreams = MAX_APPROVAL_EVENT_STREAMS;
let activeApprovalEventStreams = 0;

export function resetApprovalEventStreamsForTests(options?: {
  max?: number;
}): void {
  activeApprovalEventStreams = 0;
  maxApprovalEventStreams = options?.max ?? MAX_APPROVAL_EVENT_STREAMS;
}

/** Sends only pending approval IDs; callers fetch each item through Activity. */
export async function approvalEventStream(
  agent: ThebeAgent,
  request: Request
): Promise<Response> {
  if (activeApprovalEventStreams >= maxApprovalEventStreams) {
    return json({ ok: false, error: "too many approval event streams" }, 429);
  }
  activeApprovalEventStreams += 1;

  let initial: Awaited<ReturnType<ThebeAgent["listActivity"]>>;
  try {
    initial = await agent.listActivity("needs_approval");
  } catch {
    activeApprovalEventStreams = Math.max(0, activeApprovalEventStreams - 1);
    return json({ ok: false, error: "approval events unavailable" }, 503);
  }

  const encoder = new TextEncoder();
  const initialIds = initial.map((item) => item.id);
  let initialIndex = 0;
  let pendingIds = new Set(initialIds);
  let liveQueue: string[] = [];
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  let polling = false;
  let connectedPending = true;
  let heartbeatPending = false;
  let unreadSince: number | undefined;
  let waiting: (() => void) | undefined;
  let waitingForQueueSpace: (() => void) | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  const wake = (): void => {
    const resolve = waiting;
    waiting = undefined;
    resolve?.();
  };

  const waitForQueueSpace = (): Promise<void> =>
    new Promise((resolve) => {
      waitingForQueueSpace = resolve;
    });

  const notifyQueueSpace = (): void => {
    const resolve = waitingForQueueSpace;
    waitingForQueueSpace = undefined;
    resolve?.();
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (pollTimer) clearInterval(pollTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    request.signal.removeEventListener("abort", close);
    activeApprovalEventStreams = Math.max(0, activeApprovalEventStreams - 1);
    wake();
    notifyQueueSpace();
    try {
      controller?.close();
    } catch {
      // The reader already cancelled the stream.
    }
  };

  const nextChunk = (): string | undefined => {
    if (connectedPending) {
      connectedPending = false;
      return ": connected\n\n";
    }
    const initialId = initialIds[initialIndex];
    if (initialId !== undefined) {
      initialIndex += 1;
      return `event: approval\ndata: ${JSON.stringify({ id: initialId })}\n\n`;
    }
    const liveId = liveQueue.shift();
    if (liveId !== undefined) {
      notifyQueueSpace();
      return `event: approval\ndata: ${JSON.stringify({ id: liveId })}\n\n`;
    }
    if (heartbeatPending) {
      heartbeatPending = false;
      return ": heartbeat\n\n";
    }
    return undefined;
  };

  const poll = async (): Promise<void> => {
    if (closed || polling) return;
    polling = true;
    try {
      const records = await agent.listActivity("needs_approval");
      if (closed) return;
      const currentIds = new Set(records.map((item) => item.id));
      for (const id of currentIds) {
        if (pendingIds.has(id)) continue;
        while (!closed && liveQueue.length >= MAX_QUEUED_APPROVAL_EVENTS) {
          await waitForQueueSpace();
        }
        if (closed) return;
        liveQueue.push(id);
        wake();
      }
      pendingIds = currentIds;
    } catch {
      // A transient store read failure leaves this connection alive for the next poll.
    } finally {
      polling = false;
    }
  };

  const stream = new ReadableStream<Uint8Array>(
    {
      start(streamController) {
        controller = streamController;
        if (request.signal.aborted) {
          close();
          return;
        }
        request.signal.addEventListener("abort", close, { once: true });
        pollTimer = setInterval(() => void poll(), APPROVAL_EVENT_POLL_MS);
        heartbeatTimer = setInterval(() => {
          if (closed) return;
          if (
            unreadSince !== undefined &&
            Date.now() - unreadSince >= APPROVAL_EVENT_HEARTBEAT_MS
          ) {
            // Output has remained unread for a full heartbeat interval.
            close();
            return;
          }
          heartbeatPending = true;
          wake();
        }, APPROVAL_EVENT_HEARTBEAT_MS);
      },
      async pull(streamController) {
        if (closed) return;
        if ((streamController.desiredSize ?? 0) > 0) {
          unreadSince = undefined;
        }
        let chunk = nextChunk();
        if (chunk === undefined) {
          await new Promise<void>((resolve) => {
            waiting = resolve;
          });
          if (closed) return;
          chunk = nextChunk();
        }
        if (chunk !== undefined) {
          try {
            streamController.enqueue(encoder.encode(chunk));
          } catch {
            close();
            return;
          }
          if ((streamController.desiredSize ?? 1) <= 0) {
            unreadSince ??= Date.now();
          }
        }
      },
      cancel() {
        close();
      },
    },
    { highWaterMark: 1 }
  );

  return new Response(stream, {
    headers: SSE_HEADERS,
  });
}

export const SESSION_LOG_IDLE_MS = 5 * 60 * 1000;
export const MAX_SESSION_LOG_STREAMS = 32;

let maxSessionLogStreams = MAX_SESSION_LOG_STREAMS;
let activeSessionLogStreams = 0;

export function resetSessionLogStreamsForTests(options?: {
  max?: number;
}): void {
  activeSessionLogStreams = 0;
  maxSessionLogStreams = options?.max ?? MAX_SESSION_LOG_STREAMS;
}

export function sessionLogStream(
  agent: ThebeAgent,
  thebeSessionId: string,
  request: Request,
  after: number,
  options?: { idleMs?: number; closeOnTerminal?: boolean }
): Response {
  if (activeSessionLogStreams >= maxSessionLogStreams) {
    return json({ ok: false, error: "too many log streams" }, 429);
  }
  activeSessionLogStreams += 1;
  const idleMs = options?.idleMs ?? SESSION_LOG_IDLE_MS;
  const encoder = new TextEncoder();
  let close: () => void = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let nextId = after;
      let closed = false;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let unsub: () => void = () => {};
      // Proxy keepalives do not count as session activity or advance event IDs.
      const heartbeat = setInterval(() => {
        if (!closed && (controller.desiredSize ?? 0) > 0) {
          controller.enqueue(encoder.encode(": heartbeat\n\n"));
        }
      }, SSE_HEARTBEAT_MS);
      close = () => {
        clearInterval(heartbeat);
        if (closed) {
          return;
        }
        closed = true;
        if (idleTimer) {
          clearTimeout(idleTimer);
        }
        unsub();
        activeSessionLogStreams = Math.max(0, activeSessionLogStreams - 1);
        request.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const bumpIdle = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
        }
        if (idleMs > 0) {
          idleTimer = setTimeout(close, idleMs);
        }
      };
      const send = (event: NormalizedEvent) => {
        if (closed) {
          return;
        }
        // Prefix the matching completion so reconnects replay both under the original cursor.
        const cards =
          event.type === "tool_end" && !event.isError
            ? agent
                .listingRefs(thebeSessionId, event.toolCallId)
                .flatMap((ref) => {
                  try {
                    return [agent.readListing(thebeSessionId, ref.snapshotId)];
                  } catch {
                    return [];
                  }
                })
            : [];
        const line =
          cards
            .map((card) => `event: listing\ndata: ${JSON.stringify(card)}\n\n`)
            .join("") +
          `id: ${nextId}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        nextId += 1;
        try {
          controller.enqueue(encoder.encode(line));
          bumpIdle();
        } catch {
          close();
          return;
        }
        if (
          options?.closeOnTerminal &&
          (event.type === "session_end" ||
            event.type === "error" ||
            event.type === "interrupted")
        ) {
          close();
        }
      };
      if (request.signal.aborted) {
        close();
        return;
      }
      request.signal.addEventListener("abort", close, { once: true });
      for (const event of agent.events(thebeSessionId).slice(after)) {
        send(event);
        if (closed) {
          return;
        }
      }
      if (closed) {
        return;
      }
      unsub = agent.subscribeLog(thebeSessionId, send);
      bumpIdle();
    },
    cancel() {
      close();
    },
  });
  return new Response(stream, {
    headers: SSE_HEADERS,
  });
}

export const TICKET_LOG_IDLE_MS = 5 * 60 * 1000;
export const MAX_TICKET_LOG_STREAMS = 32;

let maxTicketLogStreams = MAX_TICKET_LOG_STREAMS;
let activeTicketLogStreams = 0;

export function resetTicketLogStreamsForTests(options?: {
  max?: number;
}): void {
  activeTicketLogStreams = 0;
  maxTicketLogStreams = options?.max ?? MAX_TICKET_LOG_STREAMS;
}

export function ticketEventStream(
  log: TicketExecutionLog,
  request: Request,
  after: number
): Response {
  if (activeTicketLogStreams >= maxTicketLogStreams) {
    return json({ ok: false, error: "too many log streams" }, 429);
  }
  activeTicketLogStreams += 1;
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let cursor = after;
      let closed = false;
      let idle: ReturnType<typeof setTimeout> | undefined;
      let unsubscribe = () => {};
      close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(idle);
        unsubscribe();
        request.signal.removeEventListener("abort", close);
        activeTicketLogStreams = Math.max(0, activeTicketLogStreams - 1);
        try {
          controller.close();
        } catch {
          // A cancelled stream is already closed.
        }
      };
      const send = () => {
        if (closed) return;
        const page = log.read(cursor);
        for (const event of page.events) {
          try {
            controller.enqueue(
              encoder.encode(
                `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
              )
            );
          } catch {
            close();
            return;
          }
        }
        cursor = page.next;
        if (log.finished()) close();
        else {
          clearTimeout(idle);
          idle = setTimeout(close, TICKET_LOG_IDLE_MS);
        }
      };
      if (request.signal.aborted) {
        close();
        return;
      }
      request.signal.addEventListener("abort", close, { once: true });
      unsubscribe = log.subscribe(send);
      send();
    },
    cancel() {
      close();
    },
  });
  return new Response(stream, {
    headers: SSE_HEADERS,
  });
}

export const WORKER_LOG_IDLE_MS = 5 * 60 * 1000;
export const MAX_WORKER_LOG_STREAMS = 32;

let maxWorkerLogStreams = MAX_WORKER_LOG_STREAMS;
let activeWorkerLogStreams = 0;

export function resetWorkerLogStreamsForTests(options?: {
  max?: number;
}): void {
  activeWorkerLogStreams = 0;
  maxWorkerLogStreams = options?.max ?? MAX_WORKER_LOG_STREAMS;
}

export function workerEventStream(
  agent: ThebeAgent,
  runId: string,
  request: Request,
  options?: { idleMs?: number }
): Response {
  if (activeWorkerLogStreams >= maxWorkerLogStreams) {
    return json({ ok: false, error: "too many log streams" }, 429);
  }
  const run = agent.getSubagent(runId);
  if (!run) {
    return json({ ok: false, error: "subagent not found" }, 404);
  }
  activeWorkerLogStreams += 1;
  const idleMs = options?.idleMs ?? WORKER_LOG_IDLE_MS;
  const encoder = new TextEncoder();
  let close: () => void = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let nextId = 0;
      let closed = false;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let unsub: () => void = () => {};
      close = () => {
        if (closed) return;
        closed = true;
        if (idleTimer) clearTimeout(idleTimer);
        unsub();
        activeWorkerLogStreams = Math.max(0, activeWorkerLogStreams - 1);
        request.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const bumpIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (idleMs > 0) idleTimer = setTimeout(close, idleMs);
      };
      const send = (snapshot: Parameters<typeof toProductWorker>[0]) => {
        if (closed) return;
        const line = `id: ${nextId}\nevent: worker_update\ndata: ${JSON.stringify(toProductWorker(snapshot))}\n\n`;
        nextId += 1;
        try {
          controller.enqueue(encoder.encode(line));
          bumpIdle();
        } catch {
          close();
          return;
        }
        if (isTerminalWorkerStatus(snapshot.status)) close();
      };

      if (request.signal.aborted) {
        close();
        return;
      }
      request.signal.addEventListener("abort", close, { once: true });
      send(run);
      if (closed) return;
      unsub = agent.subscribeSubagent(runId, (update) => send(update.run));
      bumpIdle();
    },
    cancel() {
      close();
    },
  });
  return new Response(stream, {
    headers: SSE_HEADERS,
  });
}

function isTerminalWorkerStatus(status: string): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted"
  );
}

export const CAPABILITY_RUN_LOG_IDLE_MS = 5 * 60 * 1000;
export const MAX_CAPABILITY_RUN_LOG_STREAMS = 32;

let maxCapabilityRunLogStreams = MAX_CAPABILITY_RUN_LOG_STREAMS;
let activeCapabilityRunLogStreams = 0;

export function resetCapabilityRunLogStreamsForTests(options?: {
  max?: number;
}): void {
  activeCapabilityRunLogStreams = 0;
  maxCapabilityRunLogStreams = options?.max ?? MAX_CAPABILITY_RUN_LOG_STREAMS;
}

export async function capabilityRunEventStream(
  agent: ThebeAgent,
  runId: string,
  request: Request,
  options?: { idleMs?: number }
): Promise<Response> {
  if (activeCapabilityRunLogStreams >= maxCapabilityRunLogStreams) {
    return json({ ok: false, error: "too many log streams" }, 429);
  }
  const run = await agent.getCapabilityRun(runId);
  if (!run) {
    return json({ ok: false, error: "capability run not found" }, 404);
  }
  activeCapabilityRunLogStreams += 1;
  const idleMs = options?.idleMs ?? CAPABILITY_RUN_LOG_IDLE_MS;
  const encoder = new TextEncoder();
  let close: () => void = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let nextId = 0;
      let closed = false;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let unsub: () => void = () => {};
      close = () => {
        if (closed) return;
        closed = true;
        if (idleTimer) clearTimeout(idleTimer);
        unsub();
        activeCapabilityRunLogStreams = Math.max(
          0,
          activeCapabilityRunLogStreams - 1
        );
        request.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const bumpIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (idleMs > 0) idleTimer = setTimeout(close, idleMs);
      };
      const send = (snapshot: CapabilityRun) => {
        if (closed) return;
        const line = `id: ${nextId}\nevent: capability_update\ndata: ${JSON.stringify(snapshot)}\n\n`;
        nextId += 1;
        try {
          controller.enqueue(encoder.encode(line));
          bumpIdle();
        } catch {
          close();
          return;
        }
        if (isTerminalCapabilityRunStatus(snapshot.status)) close();
      };

      if (request.signal.aborted) {
        close();
        return;
      }
      request.signal.addEventListener("abort", close, { once: true });
      unsub = agent.subscribeCapabilityRun(runId, send);
      send(run);
    },
    cancel() {
      close();
    },
  });
  return new Response(stream, {
    headers: SSE_HEADERS,
  });
}

function isTerminalCapabilityRunStatus(status: string): boolean {
  return (
    status === "succeeded" || status === "failed" || status === "interrupted"
  );
}
