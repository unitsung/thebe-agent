import { z } from "zod";
import { httpError } from "../types.ts";
import type {
  AgentRuntime,
  RuntimeModelRef,
  RuntimeUsageEntry,
} from "../runtime/interface.ts";

const batch = z
  .object({
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    origin: z.string().min(1),
    consent: z.literal(true),
    language: z.string().regex(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/),
    lines: z.array(z.string().max(2000)).min(1).max(80),
  })
  .strict();

export function translationApi(
  runtime: AgentRuntime,
  selected: () => Promise<RuntimeModelRef | undefined>,
  checkReady: () => void,
  record: (
    scope: string,
    entries: Omit<RuntimeUsageEntry, "entryId">[]
  ) => Promise<void>
) {
  async function resolve() {
    const model = await selected();
    const client = model && runtime.translator?.(model);
    if (model && client)
      return {
        client,
        target: {
          providerId: model.providerId,
          modelId: model.modelId,
          origin: client.origin,
        },
      };
  }
  return {
    async translationTarget() {
      return (await resolve())?.target;
    },
    async translateLines(body: Record<string, unknown>, signal: AbortSignal) {
      const parsed = batch.safeParse(body);
      if (
        !parsed.success ||
        parsed.data.lines.join("").length > 12000 ||
        !parsed.data.lines.join("").trim()
      )
        throw httpError(
          400,
          "Expected a confirmed translation target, language and text lines",
          "invalid_translation"
        );
      const { providerId, modelId, origin, lines, language } = parsed.data;
      const route = await resolve();
      if (
        !route ||
        route.target.origin !== origin ||
        route.target.providerId !== providerId ||
        route.target.modelId !== modelId
      )
        throw httpError(
          409,
          "Check the translation destination again",
          "translation_target_changed"
        );
      checkReady();
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
      const failure = () =>
        httpError(
          deadline.aborted ? 504 : 502,
          "Translation unavailable",
          "translation_failed"
        );
      if (deadline.aborted) throw failure();
      const result = await route.client
        .translate(lines, language, deadline)
        .catch(() => {
          throw failure();
        });
      if (result.usage) {
        const { cost, ...tokens } = result.usage;
        await record("translation", [
          { providerId, modelId, tokens, cost: cost ?? 0 },
        ]);
      }
      if (!result.lines || deadline.aborted) throw failure();
      return { lines: result.lines };
    },
  };
}
