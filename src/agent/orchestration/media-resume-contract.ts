import { z } from "zod";
export const mediaRef = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[\w.:-]+$/);
export const mediaTitle = z
  .string()
  .trim()
  .min(1)
  .refine((s) => !/(?:\w+:\/\/|magnet:|cookie:|bearer\s|\p{Cc})/iu.test(s));
export const mountedFile = z
  .string()
  .max(1024)
  .startsWith("/")
  .refine(
    (path) =>
      !/[\p{Cc}\p{Bidi_Control}\\?#%]|:\/\//u.test(path) &&
      path
        .slice(1)
        .split("/")
        .every((part) => part && part !== "." && part !== "..")
  );
const number = z.int().positive();
const episode = { query: mediaTitle.max(128), season: number, episode: number };
const receipt = z.literal("receipt");
const progress = z.literal("progress");

// These are the only reads that may cross a session boundary. Never persist an
// action, approval, selection handle, tool reply or playback URL.
export const request = z.union([
  z.strictObject({
    intent: receipt,
    ...episode,
    type: z.literal("tv").optional(),
    year: number.optional(),
    tmdbId: number.optional(),
  }),
  z.strictObject({
    intent: z.literal("subtitle_receipt"),
    ...episode,
    sourceId: mediaRef,
  }),
  z.strictObject({
    intent: receipt,
    type: z.literal("movie"),
    query: mediaTitle.max(128),
    year: number,
    tmdbId: number,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("openstrm"),
    executionId: mediaRef,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("openlist"),
    path: mountedFile,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("mediary"),
    tmdbId: number,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("mediary").optional(),
    runId: mediaRef,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("pipeline").optional(),
    jobId: mediaRef,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("cue").optional(),
    ref: mediaRef,
  }),
]);
export function service(q: z.infer<typeof request>) {
  if (q.intent !== "progress") return "episode" in q ? "episodes" : "mediary";
  if ("jobId" in q) return "pipeline";
  if ("ref" in q) return "cue";
  if ("runId" in q) return "mediary";
  return q.provider;
}

export const resumeService = z.enum([
  "mediary",
  "openlist",
  "openstrm",
  "episodes",
  "pipeline",
  "cue",
]);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const entry = z.strictObject({
  request,
  scope: fingerprint,
  at: number,
  identity: fingerprint.optional(),
  recovery: z.enum(["pending", "checked", "review"]).optional(),
  checkedAt: number.optional(),
});
export type MediaEntry = z.infer<typeof entry>;
export const entries = z.array(entry).max(64);
export type MediaResume = {
  find(provider?: string):
    | {
        status:
          | "no_checkpoint"
          | "configuration_changed"
          | "checkpoint_unavailable";
      }
    | ({ status: "ready"; name: z.infer<typeof resumeService> } & z.infer<
        typeof entry
      >);
  save(
    input: unknown,
    identity?: string,
    recovery?: MediaEntry["recovery"]
  ): boolean;
};
