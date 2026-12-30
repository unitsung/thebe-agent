import { expect, it } from "vitest";
import { createNotificationService } from "../../../../src/agent/communication/notifications/service.ts";
import { NotificationInputError } from "../../../../src/agent/communication/notifications/settings.ts";

const old = "https://old.example.test/api";
const next = "https://new.example.test/api";

it.each([
  ["ntfy", "url", "token", old, next],
  ["ntfy", "url", "token", old, undefined],
  ["gotify", "url", "token", undefined, next],
  ["bark", "server", "deviceKey", old, next],
  ["dingtalk", "url", "secret", old, next],
  ["feishu-webhook", "webhookUrl", "secret", old, next],
  ["webhook", "url", "secret", old, old + "/other"],
  ["webhook", "url", "secret", old + "?token=private", next],
] as const)(
  "binds the masked %s %s credential to its endpoint (%s, %s to %s)",
  async (source, endpoint, key, before, after) => {
    const sent: Record<string, string>[] = [];
    const service = createNotificationService({
      adapters: [
        {
          id: source,
          accepts: () => true,
          async send({ target }) {
            sent.push(target.channel.address!);
            return { status: "sent" };
          },
        },
      ],
    });
    const address: Record<string, string> = { [key]: "original-key" };
    if (before) address[endpoint] = before;
    const saved = await service.updateSettings({
      targets: [{ id: "ops", channel: { source, thread: "ops", address } }],
    });
    const target = saved.targets[0]!;
    const fields = target.channel.address!;
    expect(fields[key]).toBe("***REDACTED***");
    target.label = "New label";
    await service.updateSettings(saved);
    if (after) fields[endpoint] = after;
    else delete fields[endpoint];
    await expect(service.updateSettings(saved)).rejects.toBeInstanceOf(
      NotificationInputError
    );
    await service.test("ops");
    fields[key] = "replacement-key";
    await service.updateSettings(saved);
    await service.test("ops");
    expect(sent).toEqual([
      address,
      { ...(after ? { [endpoint]: after } : {}), [key]: "replacement-key" },
    ]);
  }
);

it("allows changing the ntfy server after clearing the token", async () => {
  const service = createNotificationService({});
  const saved = await service.updateSettings({
    targets: [
      {
        id: "ops",
        channel: {
          source: "ntfy",
          thread: "ops",
          address: { topic: "alerts", url: old, token: "original-key" },
        },
      },
    ],
  });
  saved.targets[0]!.channel.address = { topic: "alerts", url: next };
  const result = await service.updateSettings(saved);
  expect(result.targets[0]?.channel.address).toEqual({
    topic: "alerts",
    url: next,
  });
});
