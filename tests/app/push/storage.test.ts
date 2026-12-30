import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDeviceRegistry } from "../../../src/delivery/http/access/devices.ts";
import { createPushIdentity } from "../../../src/app/push/identity.ts";
import {
  createPushNotifier,
  type DurablePushNotifier,
} from "../../../src/app/push/notifier.ts";

const fault = vi.hoisted(() => ({ code: "" }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  function fail() {
    throw Object.assign(new Error("/private/secret-token"), {
      code: fault.code,
    });
  }
  return {
    ...fs,
    writeFileSync(...args: Parameters<typeof fs.writeFileSync>) {
      if (
        ["ENOSPC", "EACCES"].includes(fault.code) &&
        String(args[0]).includes("push-outbox")
      )
        fail();
      return fs.writeFileSync(...args);
    },
    renameSync(...args: Parameters<typeof fs.renameSync>) {
      if (fault.code === "EIO" && String(args[1]).endsWith("push-outbox.json"))
        fail();
      return fs.renameSync(...args);
    },
  };
});

let dir: string;
let file: string;
const instances: DurablePushNotifier[] = [];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "thebe-storage-"));
  file = join(dir, "push-outbox.json");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T08:00:00Z"));
});
afterEach(async () => {
  for (const instance of instances.splice(0)) instance.close();
  fault.code = "";
  vi.useRealTimers();
  await chmod(dir, 0o700);
  await rm(dir, { recursive: true, force: true });
});

const notice = (id: string) => ({
  id,
  ticket: "same",
  category: "thebe.activity",
  title: "private-title",
  body: "private-body",
  deepLink: "thebe://goal/a",
});
async function setup() {
  const devices = createDeviceRegistry({ dir });
  await devices.register({
    platform: "ios",
    token: "secret-token",
    relayDeviceId: "one",
    categories: ["thebe.activity"],
  });
  const requests: string[] = [];
  const open = (persistent = true) => {
    const instance = createPushNotifier({
      relayUrl: "https://relay.example",
      identity: createPushIdentity(),
      devices,
      dir: persistent ? dir : undefined,
      fetch: async (_url, init) => {
        const event = JSON.parse(String(init?.body));
        requests.push(event.id);
        if (
          event.id === "waiting" &&
          requests.filter((id) => id === "waiting").length === 1
        )
          return Response.json({ code: "delivery_paused" }, { status: 503 });
        return Response.json({ ok: true });
      },
    });
    instances.push(instance);
    return instance;
  };
  return { open, requests };
}

it.each([
  ["ENOSPC", "disk_full"],
  ["EIO", "io_error"],
  ["readonly", "permission_denied"],
])(
  "recovers the latest pending snapshot after %s without a new event",
  async (code, reason) => {
    const { open, requests } = await setup();
    const notifier = open();
    await notifier.notify(notice("delivered"));
    await notifier.flush();
    const good = await readFile(file, "utf8");
    fault.code =
      code === "readonly" && process.getuid?.() === 0 ? "EACCES" : code;
    if (fault.code === "readonly") await chmod(dir, 0o500);
    await notifier.notify(notice("accepted-during-outage"));
    await notifier.flush();
    await notifier.notify(notice("waiting"));
    await notifier.flush();
    await notifier.notify(notice("later"));
    expect(notifier.status()).toMatchObject({
      pending: 2,
      storage: {
        state: "write_error",
        reason,
        unsavedChanges: expect.any(Number),
      },
    });
    expect(JSON.stringify(notifier.status())).not.toMatch(
      /private|secret-token/
    );
    expect(await readFile(file, "utf8")).toBe(good);
    fault.code = "";
    await chmod(dir, 0o700);
    await vi.advanceTimersByTimeAsync(5000);
    expect(notifier.status()).toMatchObject({
      storage: {
        state: "saved",
        unsavedChanges: 0,
        lastSavedAt: "2026-12-10T08:00:05.000Z",
      },
    });
    notifier.close();
    const restart = open();
    await restart.notify(notice("accepted-during-outage"));
    await restart.flush();
    expect(restart.status().pending).toBe(2);
    await vi.advanceTimersByTimeAsync(55000);
    await restart.flush();
    expect(requests.at(-1)).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1000);
    await restart.flush();
    expect(requests).toEqual([
      "delivered",
      "accepted-during-outage",
      "waiting",
      "waiting",
      "later",
    ]);
    expect(
      (await readdir(dir)).filter((name) => name.endsWith(".tmp"))
    ).toEqual([]);
  }
);

it.each(["not-json", '{"version":1,"entries":[{}],"finished":[],"seq":{}}'])(
  "preserves an unreadable snapshot and reports it safely",
  async (raw) => {
    const { open } = await setup();
    await writeFile(file, raw);
    const notifier = open();
    expect(notifier.status()).toMatchObject({
      storage: { state: "read_error", reason: "corrupt_file" },
    });
    await notifier.notify(notice("new"));
    await notifier.flush();
    const copy = (await readdir(dir)).find((name) =>
      name.startsWith("push-outbox.json.corrupt-")
    );
    expect(copy).toBeDefined();
    expect(await readFile(join(dir, copy!), "utf8")).toBe(raw);
    expect(notifier.status()).toMatchObject({
      storage: { state: "saved", quarantined: true },
    });
  }
);

it("distinguishes an in-memory queue from a failed write", async () => {
  const { open } = await setup();
  expect(open(false).status()).toMatchObject({
    storage: { state: "memory_only", unsavedChanges: 0 },
  });
});
