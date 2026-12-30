import { expect, it } from "vitest";
import { fitJsonText } from "../../../../src/plugins/communication/notifications/json-text.ts";

it("keeps the link when it fits with the entire short body", () => {
  const suffix = "https://example.org";
  const envelope = { text: "" };
  const maxBytes = Buffer.byteLength(JSON.stringify({ text: "hi" + suffix }));
  expect(fitJsonText("hi", { envelope, maxBytes, suffix })).toBe("hi" + suffix);
});
import {
  classifyHttp,
  truncate,
  truncateUtf8,
} from "../../../../src/plugins/communication/notifications/shared.ts";

it("keeps credentials echoed by the transport and provider out of delivery records", () => {
  const text = "https://example.test/hook/private-key";
  const failed = classifyHttp({ kind: "error", error: new Error(text) });
  const rejected = classifyHttp({
    kind: "response",
    response: new Response(text, { status: 403 }),
    body: { error: text },
    text,
  });
  expect(failed.status).toBe("retry");
  expect(rejected.status).toBe("discard");
  expect(JSON.stringify([failed, rejected])).not.toContain("private-key");
});

it("truncates multilingual messages on a complete character within the transport limit", () => {
  expect(truncate("云🌏提醒", 3)).toBe("云…");
  expect(truncateUtf8("云🌏提醒", 10)).toBe("云🌏…");
  expect(truncateUtf8("云🌏提醒", 9)).toBe("云…");
  expect(truncateUtf8("云🌏提醒", 13)).toBe("云🌏提醒");
});
