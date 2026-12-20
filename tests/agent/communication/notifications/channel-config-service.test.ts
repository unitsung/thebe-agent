import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import { createThebeApp } from "../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import { createNotificationChannelConfigStore } from "../../../../src/agent/communication/notifications/channel-config.ts";
import { createNotificationChannelConfigService } from "../../../../src/agent/communication/notifications/channel-config-service.ts";
import type { NotificationAdapter } from "../../../../src/agent/communication/notifications/types.ts";

function adapter(id: string): NotificationAdapter {
  return {
    id,
    accepts: () => true,
    send: async () => ({ status: "sent" }),
  };
}

describe("notification channel config service", () => {
  it("rebuilds adapters when the owner writes the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-config-service-"));
    try {
      let built: string[] = [];
      const service = createNotificationChannelConfigService({
        dir,
        buildAdapters: (config) => [
          adapter("webhook"),
          ...(config.telegram?.botToken ? [adapter("telegram")] : []),
        ],
        onChange: (adapters) => {
          built = adapters.map((entry) => entry.id);
        },
        watch: true,
      });
      await service.start();
      try {
        await createNotificationChannelConfigStore({ dir }).set({
          telegram: { botToken: "watch-me" },
        });
        await waitFor(() => built.includes("telegram"));
        expect(built).toContain("telegram");
      } finally {
        service.stop();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("stops and restarts the app config watcher across agent.quiesce and agent.unquiesce", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-app-config-watch-"));
    try {
      let builds = 0;
      const provider: ContainerInfoProvider = {
        listContainers: async () => [],
        inspectContainer: async () => {
          throw new Error("unused");
        },
        getContainerLogs: async () => "",
        getStatusSummary: async () => ({
          totalContainers: 0,
          runningContainers: 0,
          pausedContainers: 0,
          exitedContainers: 0,
          lastUpdated: 0,
        }),
      };
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider,
        notificationConfig: {
          dir,
          watch: true,
          build: () => {
            builds += 1;
            return [];
          },
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 40));

      const store = createNotificationChannelConfigStore({ dir });
      await app.agent.quiesce();
      const buildsAfterQuiesce = builds;
      await store.set({ telegram: { botToken: "after-quiesce" } });
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(builds).toBe(buildsAfterQuiesce);

      await app.agent.unquiesce();
      await new Promise((resolve) => setTimeout(resolve, 40));
      await store.set({ telegram: { botToken: "after-unquiesce" } });
      await waitFor(() => builds > buildsAfterQuiesce);
      expect(builds).toBeGreaterThan(buildsAfterQuiesce);
      await app.agent.quiesce();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

async function waitFor(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("timed out waiting for the config watcher");
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
