import * as z from "zod";

export const LocaleSchema = z.enum(["zh", "en"]);

export const ThinkingLevelSchema = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

export const ModelRefSchema = z.object({
  providerId: z.string(),
  modelId: z.string(),
});

export const ModelInfoSchema = ModelRefSchema.extend({
  displayName: z.string().optional(),
  supportsThinking: z.boolean().optional(),
  available: z.boolean().optional(),
});

export const RuntimeAttachmentSchema = z.object({
  mediaType: z.string().optional(),
  name: z.string().optional(),
  previewUrl: z.string().optional(),
});

export const RuntimeMessageSchema = z.object({
  id: z.string().optional(),
  role: z.string(),
  text: z.string().optional(),
  thinking: z.string().optional(),
  toolName: z.string().optional(),
  toolCallId: z.string().optional(),
  isError: z.boolean().optional(),
  attachments: z.array(RuntimeAttachmentSchema).optional(),
});

export const PendingPermissionItemSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  toolName: z.string(),
  argsSummary: z.string().optional(),
  risk: z.enum(["high", "standard"]).optional(),
});

export const SessionSummarySchema = z.object({
  thebeSessionId: z.string(),
  runtimeId: z.string().optional(),
  title: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  lastActiveAt: z.string().optional(),
  parentThebeSessionId: z.string().optional(),
  status: z.enum(["idle", "running", "awaiting_permission"]).optional(),
  streaming: z.boolean().optional(),
});

export const HealthResponseSchema = z.looseObject({
  ok: z.boolean().optional(),
  runtimeId: z.string().optional(),
  version: z.string().optional(),
});

export const SseLogEventSchema = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
  output: z.unknown().optional(),
  isError: z.boolean().optional(),
});

export type PendingPermissionItemParsed = z.infer<
  typeof PendingPermissionItemSchema
>;
export type SseLogEventParsed = z.infer<typeof SseLogEventSchema>;

/** Parse a JSON string and validate it with a Zod schema, returning null on any failure. */
export function safeParseJson<T>(raw: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** Validate a decoded SSE log event object, returning null if malformed. */
export function parseSseLogEvent(raw: unknown): SseLogEventParsed | null {
  const result = SseLogEventSchema.safeParse(raw);
  return result.success ? result.data : null;
}

/** Filter and validate an untrusted permission list payload, dropping malformed entries. */
export function parsePendingPermissions(
  raw: unknown
): PendingPermissionItemParsed[] {
  if (!Array.isArray(raw)) return [];
  const valid: PendingPermissionItemParsed[] = [];
  for (const item of raw) {
    const result = PendingPermissionItemSchema.safeParse(item);
    if (result.success) valid.push(result.data);
  }
  return valid;
}
