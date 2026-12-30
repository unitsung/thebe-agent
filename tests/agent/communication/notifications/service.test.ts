import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createNotificationService } from "../../../../src/agent/communication/notifications/service.ts";
import type { NotificationSettingsStore } from "../../../../src/agent/communication/notifications/settings.ts";
import type {
  Notification,
  NotificationAdapter,
  NotificationSettings,
  NotificationTarget,
} from "../../../../src/agent/communication/notifications/types.ts";

function target(
  id: string,
  overrides: Partial<NotificationTarget> = {}
): NotificationTarget {
  return {
    id,
    channel: { source: "webhook", thread: id },
    categories: "all",
    enabled: true,
    ...overrides,
  };
}

function notice(overrides: Partial<Notification>): Notification {
  return {
    id: "event-1",
    category: "pipeline",
    priority: "normal",
    title: "Thebe",
    body: "The pipeline finished.",
    createdAt: "2026-11-14T10:00:00.000Z",
    ...overrides,
  };
}

describe("notification service", () => {
  const slack = (url: string) =>
    target("ops", {
      channel: { source: "slack", thread: "ops", address: { url } },
    });
  const original = slack("https://example.test/old");
  const replacement = slack("https://example.test/new");

  it.each([
    { edit: "disable", targets: [{ ...original, enabled: false }] },
    { edit: "delete", targets: [] },
    { edit: "change address", targets: [replacement] },
    {
      edit: "change filters",
      targets: [{ ...original, categories: ["attention"] }],
    },
  ])(
    "skips a stale retry after restart on $edit and retains Ticket deliveries",
    async ({ targets }) => {
      const dir = await mkdtemp(join(tmpdir(), "thebe-retry-"));
      let now = new Date("2026-11-14T10:00:00Z");
      const sent: string[] = [];
      const adapter: NotificationAdapter = {
        id: "slack",
        accepts: () => true,
        send: async ({ target }) => {
          sent.push(String(target.channel.address?.url));
          return sent.length <= 2
            ? { status: "retry", reason: "busy", retryAfterMs: 60_000 }
            : { status: "sent" };
        },
      };
      const open = () =>
        createNotificationService({ dir, now: () => now, adapters: [adapter] });
      let service = open();
      try {
        await service.updateSettings({ targets: [original] });
        const ticket = {
          ...slack("https://example.test/ticket"),
          id: "incident",
        };
        await service.notify(notice({ ticketId: "ticket", goalId: "goal" }), {
          extraTargets: [ticket],
        });
        await service.flush();
        expect((await service.status()).pending).toBe(2);
        await service.updateSettings({ targets });
        await service.stop();
        service = open();
        now = new Date("2026-11-14T10:01:01Z");
        await service.flush();
        expect(sent.slice(2)).toEqual(["https://example.test/ticket"]);
        expect((await service.status()).pending).toBe(0);
        expect(await service.history(10)).toContainEqual(
          expect.objectContaining({
            targetId: "ops",
            status: "skipped",
            reason: "routing_skipped",
          })
        );
      } finally {
        await service.stop();
        await rm(dir, { recursive: true, force: true });
      }
    }
  );

  it("recovers only the original Ticket route from an old outbox without origin fields", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-compat-"));
    const sent: string[] = [];
    const service = createNotificationService({
      dir,
      now: () => new Date("2026-11-14T10:01:00Z"),
      adapters: [
        {
          id: "slack",
          accepts: () => true,
          send: async ({ target }) => {
            sent.push(target.id);
            return { status: "sent" };
          },
        },
      ],
    });
    try {
      const ticketId = "ticket:79cc56dbadfc8b1f3e658bad666494bb";
      const ticket = { ...slack("https://example.test/ticket"), id: ticketId };
      const changed = {
        ...original,
        id: "ticket:79cc56dbadfc8b1f3e658bad666494bc",
      };
      const notification = notice({ ticketId: "ticket", goalId: "goal" });
      const entries = [ticket, changed].map(({ id, channel }) => ({
        id,
        targetId: id,
        channel,
        notification,
        state: "claimed",
        createdAt: notification.createdAt,
        nextAttemptAt: notification.createdAt,
        attempts: 1,
      }));
      await writeFile(
        join(dir, "outbox.json"),
        JSON.stringify({ version: 1, entries, finished: [] })
      );
      await service.flush();
      expect(sent).toEqual([ticketId]);
      expect((await service.status()).pending).toBe(0);
    } finally {
      await service.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("still allows a manual test while disabled and a retry after a label edit", async () => {
    let now = new Date("2026-11-14T10:00:00Z");
    const sent: string[] = [];
    const service = createNotificationService({
      now: () => now,
      adapters: [
        {
          id: "slack",
          accepts: () => true,
          send: async ({ notification }) => {
            sent.push(notification.id);
            return sent.length === 2
              ? { status: "retry", reason: "busy", retryAfterMs: 60_000 }
              : { status: "sent" };
          },
        },
      ],
    });
    try {
      await service.updateSettings({
        targets: [{ ...original, enabled: false }],
      });
      expect(await service.test("ops")).toMatchObject({
        found: true,
        attempt: { status: "sent" },
      });
      await service.updateSettings({ targets: [original] });
      await service.notify(notice({}));
      await service.flush();
      const saved = await service.settings();
      await service.updateSettings({
        ...saved,
        targets: saved.targets.map((target) => ({
          ...target,
          label: "new label",
        })),
      });
      now = new Date("2026-11-14T10:01:01Z");
      await service.flush();
      expect(sent.slice(1)).toEqual(["event-1", "event-1"]);
    } finally {
      await service.stop();
    }
  });

  it.each([
    { edit: "deletion", target: undefined },
    { edit: "address change", target: replacement },
    { edit: "disabling", target: { ...original, enabled: false } },
    {
      edit: "filter change",
      target: { ...original, categories: ["attention"] },
    },
  ])("never forwards a held digest after $edit", async ({ target }) => {
    let now = new Date("2026-11-14T10:00:00Z");
    const digest: NotificationTarget["digest"] = {
      windowMinutes: 5,
      categories: ["pipeline"],
    };
    const sent: string[] = [];
    const service = createNotificationService({
      now: () => now,
      adapters: [
        {
          id: "slack",
          accepts: () => true,
          send: async ({ notification, target }) => {
            sent.push(target.channel.address?.url + " " + notification.body);
            return { status: "sent" };
          },
        },
      ],
    });
    try {
      await service.updateSettings({ targets: [{ ...original, digest }] });
      await service.notify(notice({ title: "old" }));
      expect((await service.status()).targets[0]?.digestPending).toBe(1);
      await service.updateSettings({
        targets: target ? [{ ...target, digest }] : [],
      });
      if (target === replacement)
        await service.notify(notice({ id: "next", title: "new" }));
      now = new Date("2026-11-14T10:05:01Z");
      await service.flush();
      expect(sent).toEqual(
        target === replacement ? ["https://example.test/new • new"] : []
      );
    } finally {
      await service.stop();
    }
  });

  it("delivers each digest summary only to its originating target", async () => {
    let now = new Date("2026-11-14T10:00:00.000Z");
    const digestTarget = target("digest", {
      digest: { windowMinutes: 5, categories: ["pipeline"] },
    });
    const immediateTarget = target("immediate");
    const settings: NotificationSettings = {
      version: 1,
      targets: [digestTarget, immediateTarget],
      criticalBypassesQuietHours: true,
      rateLimitPerHour: 60,
      updatedAt: "2026-11-14T10:00:00.000Z",
    };
    const settingsStore: NotificationSettingsStore = {
      get: async () => settings,
      set: async () => settings,
    };
    const sent: Array<{
      targetId: string;
      title: string;
    }> = [];
    const service = createNotificationService({
      settings: settingsStore,
      now: () => now,
      adapters: [
        {
          id: "webhook",
          accepts: () => true,
          send: async (input) => {
            sent.push({
              targetId: input.target.id,
              title: input.notification.title,
            });
            return { status: "sent" };
          },
        },
      ],
    });

    try {
      await service.notify(
        notice({
          id: "digest-me",
          title: "Nightly run",
        })
      );
      await service.notify(
        notice({
          id: "critical",
          title: "Critical run",
          priority: "critical",
        })
      );
      await service.flush();

      now = new Date("2026-11-14T10:05:01.000Z");
      await service.flush();

      expect(
        sent
          .filter((row) => row.title === "Thebe: 1 update")
          .map((row) => row.targetId)
      ).toEqual(["digest"]);
      expect(
        sent
          .filter((row) => row.title === "Critical run")
          .map((row) => row.targetId)
          .sort()
      ).toEqual(["digest", "immediate"]);
      expect(
        sent
          .filter((row) => row.targetId === "immediate")
          .map((row) => row.title)
      ).toEqual(["Nightly run", "Critical run"]);
    } finally {
      await service.stop();
    }
  });
});
