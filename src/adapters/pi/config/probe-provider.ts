import type { RuntimeProviderConfiguration } from "../../../agent/runtime/interface.ts";

/** Use a private registry so a draft never changes an active session or resolves another provider's credentials. */
export async function probeProviderDraft(
  config: RuntimeProviderConfiguration,
  modelId: string,
  apiKey?: string
) {
  const { InMemoryCredentialStore, InMemoryModelsStore } =
    await import("@earendil-works/pi-ai");
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  const runtime = await ModelRuntime.create({
    modelsPath: null,
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  try {
    const id = "thebe-draft";
    runtime.registerProvider(id, {
      api: config.api,
      baseUrl: config.baseUrl,
      apiKey: "thebe-local",
      models: [
        {
          id: modelId,
          name: modelId,
          input: ["text"],
          reasoning: false,
          contextWindow: 8192,
          maxTokens: 256,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      ],
    });
    if (apiKey) await runtime.setRuntimeApiKey(id, apiKey);
    const model = runtime.getModel(id, modelId);
    if (!model) throw new Error("Unknown draft model");
    const started = Date.now();
    const response = await runtime.completeSimple(
      model,
      {
        messages: [
          {
            role: "user",
            timestamp: started,
            content: "Reply with exactly: ok",
          },
        ],
      },
      { signal: AbortSignal.timeout(20000), maxRetries: 0, maxTokens: 256 }
    );
    if (
      response.stopReason === "error" ||
      response.stopReason === "aborted" ||
      !response.content.some((c) => c.type === "text" && c.text.trim())
    )
      throw new Error("No reply received");
    return { latencyMs: Date.now() - started };
  } finally {
    await runtime.dispose();
  }
}
