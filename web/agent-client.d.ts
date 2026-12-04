export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export interface ModelRef {
  providerId: string;
  modelId: string;
}

export interface ModelInfo extends ModelRef {
  displayName?: string;
  supportsThinking?: boolean;
  available?: boolean;
}

export interface RuntimeAttachment {
  mediaType?: string;
  name?: string;
  previewUrl?: string;
}

export interface RuntimeMessage {
  id?: string;
  role: "user" | "assistant" | "tool" | string;
  text?: string;
  thinking?: string;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  attachments?: RuntimeAttachment[];
}

export interface ToolStep {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  output?: string;
}

export type ChatMessage =
  | {
      id: string;
      role: "user";
      text: string;
      attachments?: RuntimeAttachment[];
    }
  | {
      id: string;
      role: "assistant";
      text: string;
      thinking?: string;
      tools?: ToolStep[];
    };

export type ChatTarget =
  | { kind: "main" }
  | { kind: "new" }
  | { kind: "session"; id: string };

export interface SessionSummary {
  thebeSessionId: string;
  runtimeId?: string;
  title?: string;
  createdAt?: string;
  updatedAt?: string;
  lastActiveAt?: string;
  parentThebeSessionId?: string;
  status?: "idle" | "running" | "awaiting_permission";
  streaming?: boolean;
}

export interface PendingPermissionItem {
  id: string;
  sessionId: string;
  toolName: string;
  title?: string;
  reason?: string;
  argsSummary?: string;
  requestedAt?: string;
  rememberScopes?: string[];
  risk?: "high" | "standard";
}

export function trimToolOutput(value: unknown, maxLength?: number): string;
export function normalizeTranscript(
  rawMessages: readonly RuntimeMessage[]
): ChatMessage[];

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
export type SettingsSectionState =
  | "ready"
  | "unavailable"
  | "forbidden"
  | "error";
export function settingsSectionState(error: unknown): SettingsSectionState;

export interface SseParser {
  push(chunk: string): void;
  flush(): void;
}

export function createSseParser(
  onEvent: (event: Record<string, unknown>, eventId?: number) => void
): SseParser;

export interface PromptFileInput {
  mode?: "inline" | "reference" | "lines";
  mediaType: string;
  data?: string;
  filename?: string;
  path?: string;
}

export interface SendMessageOptions {
  mode?: "prompt" | "steer" | "followUp";
  model?: ModelRef;
  thinking?: ThinkingLevel;
  files?: PromptFileInput[];
}

type Json = Promise<any>;

export interface AgentClient {
  close(): void;
  getNotificationSettings(): Json;
  putNotificationSettings(settings: unknown): Json;
  listNotificationChannels(): Json;
  getNotificationConfig(): Json;
  putNotificationConfig(config: unknown): Json;
  getNotificationStatus(): Json;
  getNotificationHistory(): Json;
  getApprovalHistory(): Json;
  listPendingNotificationPermissions(): Json;
  listActivityApprovals(): Json;
  getActivity(id: string): Json;
  denyActivity(id: string): Json;
  approveActivity(item: Record<string, unknown>): Json;
  testNotificationTarget(targetId: string): Json;
  getQuietHours(): Json;
  putQuietHours(quietHours: unknown | null): Json;
  listDevices(): Json;
  listManagedPushDevices(): Json;
  createPushInvitation(): Json;
  updatePushDevice(
    id: string,
    values: { alias?: string; ticketAlerts?: boolean }
  ): Json;
  revokePushDevice(id: string): Json;
  testPushDevice(id: string): Json;
  deleteDevice(id: string): Json;
  getPushIdentity(): Json;
  listImPlatforms(): Json;
  listImChannels(): Json;
  addImChannel(input: {
    platform: string;
    label: string;
    credentials: Record<string, string>;
  }): Json;
  removeImChannel(id: string): Json;
  testImChannel(id: string): Json;
  beginImLogin(input: { platform: string; label: string }): Json;
  pollImLogin(id: string): Json;
  submitImLoginCode(id: string, code: string): Json;
  cancelImLogin(id: string): Json;
  listImConversations(): Json;
  bindIm(input: unknown): Json;
  unbindIm(id: string): Json;
  getUsageSummary(): Json;
  putUsageBudget(dailyTokens: number): Json;
  getAgentSettings(): Json;
  patchAgentSettings(input: Record<string, unknown>): Json;
  getPermissionSettings(): Json;
  patchPermissionSettings(mode: string): Json;
  listTickets(): Json;
  getTicket(id: string, signal?: AbortSignal): Json;
  createTicket(input: {
    task: string;
    title?: string;
    idempotencyKey?: string;
  }): Json;
  controlTicket(
    id: string,
    action: "pause" | "resume" | "stop" | "retry"
  ): Json;
  noteTicket(id: string, text: string): Json;
  replyTicket(
    id: string,
    input:
      | { permissionId: string; permissionDecision: "allow" | "deny" }
      | { placementId: string; placementDecision: "allow" | "deny" }
      | { attentionId: string; answer: string }
      | { attentionId: string; decision: "accept" | "reject" }
  ): Json;
  listSubagents(signal?: AbortSignal): Json;
  listSubagentProfiles(signal?: AbortSignal): Json;
  getSubagent(id: string, signal?: AbortSignal): Json;
  startSubagent(input: {
    parentSessionId: string;
    profileName: string;
    task: string;
  }): Json;
  cancelSubagent(id: string): Json;
  streamSubagent(
    id: string,
    onEvent: (event: Record<string, unknown>) => void,
    signal?: AbortSignal
  ): Promise<void>;
  getSession(id: string, signal?: AbortSignal): Json;
  getSessionContext(id: string, signal?: AbortSignal): Json;
  getSessionForkPoints(
    id: string,
    signal?: AbortSignal
  ): Promise<{ points: { entryId: string; text: string }[] }>;
  getSessionPermission(id: string, signal?: AbortSignal): Json;
  setSessionPermission(
    id: string,
    mode: "plan" | "manual" | "acceptEdits" | "bypassPermissions" | null
  ): Json;
  changeSessionHistory(
    id: string,
    operation: "compact" | "revert" | "unrevert"
  ): Json;
  exportSession(id: string): Promise<{ html: string; jsonl: string }>;
  listProviders(): Json;
  authorizeProvider(id: string): Json;
  submitProviderCallback(id: string, code: string): Json;
  saveProviderApiKey(id: string, apiKey: string): Json;
  logoutProvider(id: string): Json;
  getProviderConfig(id: string): Json;
  putProviderConfig(id: string, config: unknown): Json;
  deleteProviderConfig(id: string): Json;
  listSkills(): Json;
  getSkillContent(name: string): Json;
  setSkillEnabled(name: string, enabled: boolean): Json;
  importSkill(content: string): Json;
  listMcpServers(): Json;
  listMcpTools(): Json;
  addMcpServer(input: Record<string, unknown>): Json;
  setMcpServerEnabled(name: string, enabled: boolean): Json;
  removeMcpServer(name: string): Json;
  listMachineServices(): Json;
  assignMachineService(id: string, machine: string): Json;
  checkMachineService(id: string): Json;
  getStorageSettings(): Json;
  putStorageSettings(input: { backends: unknown[]; revision: string }): Json;
  health(): Promise<unknown>;
  systemStatus(): Promise<unknown>;
  isolation(): Promise<unknown>;
  telemetry(signal?: AbortSignal): Promise<{
    hostname: string;
    uptimeSeconds: number;
    cpuPercent: number;
    memoryPercent: number;
    memoryUsedBytes: number;
    memoryTotalBytes: number;
    diskPercent: number | null;
    diskUsedBytes: number | null;
    diskTotalBytes: number | null;
    gpuPercent: number | null;
    rxBytesPerSec: number;
    txBytesPerSec: number;
    sampledAt: string;
  }>;
  listActivity(
    limit?: number,
    signal?: AbortSignal
  ): Promise<{
    items: Array<Record<string, unknown>>;
  }>;
  history(signal?: AbortSignal): Promise<ChatMessage[]>;
  sessionHistory(
    target: ChatTarget,
    signal?: AbortSignal
  ): Promise<{
    sessionId: string | null;
    initialized: boolean;
    messages: ChatMessage[];
  }>;
  listSessions(signal?: AbortSignal): Promise<SessionSummary[]>;
  createSession(
    options?: { title?: string; model?: ModelRef },
    signal?: AbortSignal
  ): Promise<SessionSummary>;
  renameSession(sessionId: string, title: string): Promise<SessionSummary>;
  forkSession(sessionId: string, entryId?: string): Promise<SessionSummary>;
  deleteSession(sessionId: string): Promise<{ ok: boolean }>;
  sendMessage(
    target: ChatTarget,
    text: string,
    options?: SendMessageOptions
  ): Promise<{
    text?: string;
    tools?: unknown;
    thebeSessionId?: string;
  }>;
  interruptSession(target: ChatTarget): Promise<{ ok: boolean }>;
  logCursor(signal?: AbortSignal): Promise<number>;
  logCursorFor(sessionId: string, signal?: AbortSignal): Promise<number>;
  streamSessionLog(
    after: number,
    onEvent: (event: Record<string, unknown>) => void,
    signal?: AbortSignal
  ): Promise<void>;
  streamSessionLogFor(
    sessionId: string,
    after: number,
    onEvent: (event: Record<string, unknown>) => void,
    signal?: AbortSignal
  ): Promise<void>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  setSessionModel(sessionId: string, model: ModelRef): Promise<{ ok: boolean }>;
  setSessionThinking(
    sessionId: string,
    level: ThinkingLevel
  ): Promise<{
    ok: boolean;
    thinking?: { level: ThinkingLevel; availableLevels?: ThinkingLevel[] };
  }>;
  listPermissions(signal?: AbortSignal): Promise<PendingPermissionItem[]>;
  resolvePermission(
    permissionId: string,
    options: { response: "allow" | "deny"; remember?: boolean }
  ): Promise<{ ok: boolean }>;
  send(
    text: string,
    options?: SendMessageOptions
  ): Promise<{
    text?: string;
    tools?: unknown;
    thebeSessionId?: string;
  }>;
  interrupt(): Promise<{ ok: boolean }>;
}

export function createAgentClient(token: string): AgentClient;
