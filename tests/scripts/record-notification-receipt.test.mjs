import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { reportDelivery } from "../../scripts/record-notification-receipt.mjs";

it("reports a receipt only to the configured Core and never follows a redirect", async () => {
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, token: req.headers["x-thebe-token"], body });
    if (calls.length === 1) res.writeHead(307, { location: "/redirect" });
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    const proof = "c".repeat(64);
    const link = origin + "/web/#notification-test=" + proof;
    const token = "local-credential";
    for (const invalid of [
      link + "&other=1",
      link.replace("127.0.0.1", "localhost"),
      link.replace("/web/", "/other/"),
      link.replace("/web/", "/web/?send=1"),
      link.replace("127.0.0.1", "user@127.0.0.1"),
    ]) {
      expect(await reportDelivery(invalid, origin, token)).toBe(false);
    }
    expect(await reportDelivery(link, origin, "")).toBe(false);
    expect(calls).toHaveLength(0);
    await expect(reportDelivery(link, origin, token)).rejects.toThrow();
    expect(calls).toEqual([
      {
        url: "/v1/notifications/test/receipt",
        token,
        body: JSON.stringify({ kind: "received", proof }),
      },
    ]);
  } finally {
    server.close();
  }
});
