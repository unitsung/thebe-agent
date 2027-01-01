import { createServer } from "node:http";
import { once } from "node:events";
import { it, expect } from "vitest";
import { probeProviderDraft } from "../../../../src/adapters/pi/config/probe-provider.ts";

it("probes the exact draft alias with only the supplied credential", async () => {
  let auth, model;
  const server = createServer(async (req, res) => {
    auth = req.headers.authorization;
    let data = "";
    for await (const chunk of req) data += chunk;
    model = JSON.parse(data).model;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      'data: {"id":"test","object":"chat.completion.chunk","model":"alias/flash","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    );
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("no local test port");
    const baseUrl = "http://127.0.0.1:" + address.port + "/v1";
    const result = await probeProviderDraft(
      { api: "openai-completions", baseUrl, providerId: "sample", models: [] },
      "alias/flash",
      "draft-test"
    );
    expect(auth).toBe("Bearer draft-test");
    expect(model).toBe("alias/flash");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}, 15000);
