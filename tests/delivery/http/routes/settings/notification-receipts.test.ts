import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { createNotificationService } from "../../../../../src/agent/communication/notifications/service.ts";
import type {
  NotificationDeliveryAttempt,
  NotificationDeliveryRecord,
} from "../../../../../src/agent/communication/notifications/types.ts";
import { createThebeHttpHandler } from "../../../../../src/delivery/http/handler.ts";
import {
  testLinkOrigin,
  testLinkProof,
} from "../../../../../src/agent/communication/notifications/test-link.ts";

const origin = "http://127.0.0.1:8787";
const target = {
  id: "ops",
  channel: {
    source: "webhook",
    thread: "ops",
    address: { url: "https://example.test/private" },
  },
  enabled: false,
  categories: "all",
};
const tracked = { targetId: target.id, trackReceipt: true };
const start = Date.parse("2026-12-30T10:00:00Z");
type History = { items: NotificationDeliveryRecord[] };
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) await dispose();
});

async function fixture(
  result: NotificationDeliveryAttempt = { status: "sent" }
) {
  let time = start;
  const dir = await mkdtemp(join(tmpdir(), "thebe-test-receipts-"));
  const links: string[] = [];
  const open = () =>
    createNotificationService({
      dir,
      now: () => new Date(time),
      adapters: [
        {
          id: "webhook",
          accepts: () => true,
          async send({ notification }) {
            links.push(notification.deepLink!);
            return result;
          },
        },
      ],
    });
  let notifications = open();
  cleanup.push(async () => {
    await notifications.stop();
    await rm(dir, { recursive: true, force: true });
  });
  await notifications.updateSettings({ targets: [target] });
  function call(
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    auth = true
  ) {
    const handler = createThebeHttpHandler({
      version: "test",
      notifications,
      token: auth ? "private-key" : undefined,
    });
    return handler.handle(
      new Request(origin + "/v1/notifications/" + path, {
        method:
          body === undefined ? "GET" : path === "settings" ? "PUT" : "POST",
        body: JSON.stringify(body),
        headers: {
          "x-thebe-token": "private-key",
          origin,
          "content-type": "application/json",
          ...headers,
        },
      })
    );
  }
  const receipt = (proof: string, kind = "received") =>
    call("test/receipt", { proof, kind });
  return {
    call,
    receipt,
    links,
    file: join(dir, "outbox.json"),
    advance: (seconds: number) => {
      time += seconds * 1_000;
    },
    async restart() {
      await notifications.stop();
      notifications = open();
    },
  };
}

it("only sends a test link for explicit authenticated requests with a safe matching origin", async () => {
  const { call, links } = await fixture();
  expect((await call("test", tracked, {}, false)).status).toBe(403);
  expect((await call("test", tracked, { origin: "" })).status).toBe(400);
  expect(
    (await call("test", tracked, { origin: origin + "/redirect" })).status
  ).toBe(400);
  expect(
    (await call("test", tracked, { origin: "https://elsewhere.test" })).status
  ).toBe(403);
  expect(
    (await call("test", { ...tracked, trackReceipt: "false" })).status
  ).toBe(400);
  expect(testLinkOrigin("https://core.test", "core.test")).toBe(
    "https://core.test"
  );
  expect(testLinkOrigin("http://core.test", "core.test")).toBeUndefined();
  expect(testLinkOrigin("https://user@core.test", "core.test")).toBeUndefined();
  await call("test", { targetId: target.id });
  expect(links).toEqual(["thebe://core"]);
  await call("test", tracked);
  const link = new URL(links[1]!);
  expect(link.origin + link.pathname + link.search).toBe(origin + "/web/");
  expect(testLinkProof(link.hash)).toMatch(/^[a-f0-9]{64}$/);
  expect(testLinkProof(link.hash + "&other=1")).toBeUndefined();
});

it.each(["sent", "unknown"] as const)(
  "keeps %s tests, receiver reports, link opens and manual receipts separate across restart",
  async (status) => {
    const { call, receipt, advance, restart, links, file } = await fixture(
      status === "sent" ? { status } : { status, reason: "private-error" }
    );
    const sent = (await (await call("test", tracked)).json()) as {
      eventId: string;
    };
    const proof = testLinkProof(new URL(links[0]!).hash)!;
    expect(JSON.stringify(sent)).not.toContain(proof);
    expect(await readFile(file, "utf8")).not.toContain(proof);
    const report = { proof, kind: "received" };
    expect(
      (await call("test/receipt", report, { "x-thebe-token": "" })).status
    ).toBe(401);
    expect((await call("test/receipt", report, {}, false)).status).toBe(403);
    expect(
      (await call("test/receipt", { ...report, targetId: "ops" })).status
    ).toBe(400);
    expect((await receipt(proof, "confirmed")).status).toBe(400);
    expect((await receipt("0".repeat(64))).status).toBe(409);
    expect((await call("test/receipt")).ok).toBe(false);
    const before = ((await (await call("history")).json()) as History)
      .items[0]!;
    expect(before).toMatchObject({
      eventId: sent.eventId,
      receiptExpiresAt: new Date(start + 900_000).toISOString(),
    });
    expect(
      before.receivedAt ?? before.clickedAt ?? before.confirmedAt
    ).toBeUndefined();
    advance(1);
    const receivedAt = new Date(start + 1000).toISOString();
    expect(await (await receipt(proof)).json()).toEqual({ at: receivedAt });
    advance(1);
    const clickedAt = new Date(start + 2000).toISOString();
    const [duplicate, click] = await Promise.all([
      receipt(proof),
      receipt(proof, "clicked"),
    ]);
    expect(await duplicate.json()).toEqual({ at: receivedAt });
    expect(await click.json()).toEqual({ at: clickedAt });
    await restart();
    const state = (await (await call("status")).json()) as {
      targets: { latestTest: NotificationDeliveryRecord }[];
    };
    expect(state.targets[0]?.latestTest).toEqual({
      ...before,
      receivedAt,
      clickedAt,
    });
    advance(1);
    const confirmation = await call("test/confirm", {
      eventId: sent.eventId,
      targetId: target.id,
    });
    const { confirmedAt } = (await confirmation.json()) as {
      confirmedAt: string;
    };
    expect(confirmedAt).toBe(new Date(start + 3000).toISOString());
    const exported = (await (await call("history-export")).json()) as {
      items: unknown[];
    };
    expect(exported.items).toEqual([
      {
        kind: "test",
        channel: "webhook",
        status: status === "sent" ? "accepted" : "unknown",
        ...(status === "unknown" ? { reason: "provider_result_unknown" } : {}),
        at: before.at,
        receiptExpiresAt: before.receiptExpiresAt,
        receivedAt,
        clickedAt,
        confirmedAt,
      },
    ]);
    const publicData = JSON.stringify([sent, state, before, exported]);
    expect(publicData).not.toContain(proof);
    expect(publicData).not.toMatch(/digest|endpoint|private|example.test/);
    expect(links).toHaveLength(1);
    advance(897);
    expect((await receipt(proof)).status).toBe(409);
  }
);

it("binds each proof to one recorded test and the exact current destination", async () => {
  const { call, receipt, links, advance } = await fixture();
  await call("test", tracked);
  advance(1);
  await call("test", tracked);
  const first = testLinkProof(new URL(links[0]!).hash)!;
  const second = testLinkProof(new URL(links[1]!).hash)!;
  expect(first).not.toBe(second);
  expect((await receipt(first, "clicked")).ok).toBe(true);
  const { items } = (await (await call("history")).json()) as History;
  expect(items[0]?.clickedAt).toBeUndefined();
  expect(items[1]?.clickedAt).toBeTruthy();
  const changed = {
    ...target,
    channel: {
      ...target.channel,
      address: { url: "https://example.test/new" },
    },
  };
  const update = await call("settings", { targets: [changed] });
  expect(update.ok).toBe(true);
  expect((await receipt(second)).status).toBe(409);
});

it("never records failed sends and reports failed persistence without a phantom receipt", async () => {
  const failed = await fixture({ status: "discard", reason: "rejected" });
  await failed.call("test", tracked);
  const proof = testLinkProof(new URL(failed.links[0]!).hash)!;
  expect((await failed.receipt(proof)).status).toBe(409);
  const { call, receipt, file, links } = await fixture();
  await call("test", tracked);
  await rm(file);
  await mkdir(file);
  expect((await receipt(testLinkProof(new URL(links[0]!).hash)!)).status).toBe(
    503
  );
  const { items } = (await (await call("history")).json()) as History;
  expect(items[0]?.receivedAt).toBeUndefined();
});
