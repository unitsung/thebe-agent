import {
  InMemoryCredentialStore,
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { it, expect, vi, onTestFinished } from "vitest";
import { createPiCodingAgentRuntime } from "../../../src/adapters/pi/runtime.ts";

async function setup() {
  const http = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", http);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  onTestFinished(() => modelRuntime.dispose());
  await modelRuntime.setRuntimeApiKey("typesafe", "synthetic");
  const runtime = await createPiCodingAgentRuntime({ modelRuntime });
  onTestFinished(() => runtime.dispose());
  const input = {
    providerId: "typesafe",
    modelId: "jev-latest",
    state: { kind: "container.went_down" },
    questions: {
      media: "Is this a media alert?",
      disk: "Is this a disk alert?",
    },
    signal: new AbortController().signal,
  };
  return { http, input, runtime, modelRuntime };
}
const usage = { input_tokens: 10, output_tokens: 1 };
const media = { type: "noul", noul: 0.7 };
it("uses Pi's System One transport for a batch and leaves unknown pricing unset", async () => {
  const { runtime, input, http } = await setup();
  http.mockResolvedValueOnce(
    Response.json({
      answers: { media, disk: { type: "noul", noul: 0.2 } },
      usage,
    })
  );
  expect(await runtime.classify!(input)).toEqual({
    probabilities: { media: 0.7, disk: 0.2 },
    usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 },
  });
  expect(http).toHaveBeenCalledOnce();
  const [url, req] = http.mock.calls[0]!;
  expect(String(url)).toMatch(/\/systemone$/);
  expect(JSON.parse(String(req?.body))).toMatchObject({
    model: "jev-latest",
    state: input.state,
    questions: {
      media: { type: "noul", instructions: input.questions.media },
      disk: { type: "noul", instructions: input.questions.disk },
    },
  });
});
it("retains metering when an answer is missing or out of range", async () => {
  const { runtime, input, http } = await setup();
  for (const answers of [
    { media },
    { media, disk: { type: "noul", noul: -0.1 } },
  ]) {
    http.mockResolvedValueOnce(Response.json({ answers, usage }));
    expect(await runtime.classify!(input)).toEqual({
      usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
  }
});
it("skips unavailable models and cancelled work, and does not retry or surface service errors", async () => {
  const { runtime, input, http } = await setup();
  expect(await runtime.classify!({ ...input, modelId: "missing" })).toEqual({});
  expect(
    await runtime.classify!({ ...input, signal: AbortSignal.abort() })
  ).toEqual({});
  expect(http).not.toHaveBeenCalled();
  http.mockResolvedValueOnce(
    new Response("private upstream details", { status: 503 })
  );
  expect(await runtime.classify!(input)).toEqual({});
  await runtime.quiesce();
  expect(await runtime.classify!(input)).toEqual({});
  expect(http).toHaveBeenCalledOnce();
});

it("only asks a chat model when selected and validates the full JSON response", async () => {
  const { runtime, input, modelRuntime, http } = await setup();
  const fake = fauxProvider();
  modelRuntime.registerNativeProvider(fake.provider);
  const { provider: providerId, id: modelId } = fake.getModel();
  await modelRuntime.setRuntimeApiKey(providerId, "synthetic");
  const target = { ...input, providerId, modelId };
  const answer = JSON.stringify({ media: true, disk: false });
  const invalid = [
    '{"media":true}',
    '{"media":true,"disk":"false"}',
    '{"media":true,"disk":false,"extra":false}',
    "[true,false]",
    "Prefix " + answer,
  ];
  fake.setResponses([
    fauxAssistantMessage(answer),
    ...invalid.map((text) => fauxAssistantMessage(text)),
    fauxAssistantMessage(answer, { stopReason: "length" }),
  ]);
  expect(await runtime.classify!(target)).toEqual({});
  const request = { ...target, mode: "chat" as const };
  const result = await runtime.classify!(request);
  expect(result.matches).toEqual({ media: true, disk: false });
  expect(result.probabilities).toBeUndefined();
  for (let i = 0; i <= invalid.length; i++) {
    const bad = await runtime.classify!(request);
    expect(bad.matches).toBeUndefined();
    expect(bad.probabilities).toBeUndefined();
  }
  expect(http).not.toHaveBeenCalled();
});

it("translates lines without tools and rejects responses with missing lines", async () => {
  const { runtime, modelRuntime, http } = await setup();
  await modelRuntime.setRuntimeApiKey("deepseek", "synthetic");
  const client = runtime.translator!({
    providerId: "deepseek",
    modelId: "deepseek-flash",
  })!;
  for (const content of ['["你好","世界"]', '["你好"]']) {
    const chunk = {
      id: "test",
      object: "chat.completion.chunk",
      model: "deepseek-flash",
      created: 1,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
    };
    http.mockResolvedValueOnce(
      new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
        headers: { "Content-Type": "text/event-stream" },
      })
    );
    const result = await client.translate(
      ["hello", "world"],
      "zh",
      new AbortController().signal
    );
    expect(result.lines).toEqual(
      content.includes("世界") ? ["你好", "世界"] : undefined
    );
    expect(result.usage?.input).toBe(10);
  }
  const [url, req] = http.mock.calls[0]!;
  expect(new URL(String(url)).origin).toBe(client.origin);
  const body = JSON.parse(await new Request(url, req).text());
  expect(body.tools).toBeUndefined();
  expect(body.messages).toHaveLength(2);
});

it("requests strict JSON on chat completions without tools and meters malformed answers", async () => {
  const { runtime, input, modelRuntime, http } = await setup();
  await modelRuntime.setRuntimeApiKey("deepseek", "synthetic");
  const request = {
    ...input,
    providerId: "deepseek",
    modelId: "deepseek-flash",
    mode: "chat" as const,
  };
  const chunk = {
    id: "test",
    object: "chat.completion.chunk",
    model: request.modelId,
    created: 1,
    choices: [
      {
        index: 0,
        delta: { role: "assistant", content: '{"media":true}' },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 60, completion_tokens: 12, total_tokens: 72 },
  };
  http.mockResolvedValueOnce(
    new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    })
  );
  const result = await runtime.classify!(request);
  expect(http).toHaveBeenCalledOnce();
  const [url, req] = http.mock.calls[0]!;
  const body = JSON.parse(await new Request(url, req).text());
  expect(body).toMatchObject({
    max_tokens: 1200,
    response_format: {
      type: "json_schema",
      json_schema: {
        strict: true,
        schema: {
          required: ["media", "disk"],
          properties: { media: { type: "boolean" }, disk: { type: "boolean" } },
          additionalProperties: false,
        },
      },
    },
  });
  expect(body.tools).toBeUndefined();
  expect(body.messages).toHaveLength(2);
  expect(JSON.parse(body.messages[1].content)).toEqual({
    state: input.state,
    questions: input.questions,
  });
  expect(result.usage).toMatchObject({ input: 60, output: 12 });
  expect(result.matches).toBeUndefined();
});
