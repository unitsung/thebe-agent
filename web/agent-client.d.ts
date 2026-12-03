export class AgentResponseError extends Error {
  status: number;
  serverMessage: string;
  code: string;
  constructor(
    status: number,
    options?: { serverMessage?: string; code?: string }
  );
}

export function connectionError(error: unknown): string;
export function sendError(error: unknown): string;

export interface SseParser {
  push(chunk: string): void;
  flush(): void;
}

export function createSseParser(
  onEvent: (event: Record<string, unknown>) => void
): SseParser;

export interface AgentClient {
  close(): void;
  health(): Promise<unknown>;
  systemStatus(): Promise<unknown>;
  isolation(): Promise<unknown>;
  history(
    signal?: AbortSignal
  ): Promise<Array<{ id: string; role: "user" | "assistant"; text: string }>>;
  logCursor(signal?: AbortSignal): Promise<number>;
  streamSessionLog(
    after: number,
    onEvent: (event: Record<string, unknown>) => void,
    signal?: AbortSignal
  ): Promise<void>;
  send(text: string): Promise<{
    text?: string;
    tools?: unknown;
    thebeSessionId?: string;
  }>;
  interrupt(): Promise<{ ok: boolean }>;
}

export function createAgentClient(token: string): AgentClient;
