import { expect, it, vi } from "vitest";
import {
  actionable,
  applyDownload,
  queue,
  sourceLink,
} from "../admin/pages/resources/DownloadsQueue.ts";
const hash = "a".repeat(16);
const row = {
  hash,
  engine: "aria2",
  name: "Sample data",
  phase: "downloading",
  progress: 0.25,
  capabilities: ["pause", "remove", "remove_with_files"],
  savePath: "private",
};
const sample = {
  downloads: [row],
  configured: true,
  unreachable: [],
  engines: ["aria2"],
};
const initial = queue(sample, "first");
const change = { action: "pause", row: initial.rows[0]! } as const;
const ready = () => true;

it("fails closed on stale settings or identity, uncertain queue coverage and cancelled preflight", async () => {
  expect(JSON.stringify(initial)).not.toContain("private");
  expect(actionable(initial, { ...change, action: "remove" })).toBe(false);
  expect(actionable(initial, { ...change, action: "remove_with_files" })).toBe(
    true
  );
  expect(
    actionable(queue({ ...sample, unreachable: ["offline"] }, "first"), change)
  ).toBe(false);
  expect(
    actionable(
      queue({ ...sample, downloads: [{ ...row, hash: "../bad" }] }, "first"),
      change
    )
  ).toBe(false);
  for (const [revision, name, active] of [
    ["second", row.name, true],
    ["first", "other", true],
    ["first", row.name, false],
  ] as const) {
    const api = vi.fn(async (path: string) =>
      path === "/v1/settings/integrations"
        ? { revision }
        : { ...sample, downloads: [{ ...row, name }] }
    );
    await expect(
      applyDownload(api, initial, change, () => active)
    ).rejects.toThrow("Changed");
    expect(api).toHaveBeenCalledTimes(2);
  }
});
it("checks the live queue after one accepted control and never retries an unverified effect", async () => {
  for (const observed of [true, false]) {
    const post = vi.fn(async () => ({ ok: true }));
    const run = applyDownload(
      async (path, method) => {
        if (method === "POST") {
          expect(path).toBe("/v1/downloads/" + hash + "/pause");
          return post();
        }
        if (path === "/v1/settings/integrations") return { revision: "first" };
        if (post.mock.calls.length && observed)
          return {
            ...sample,
            downloads: [{ ...row, phase: "paused", capabilities: ["resume"] }],
          };
        return sample;
      },
      initial,
      change,
      ready
    );
    if (observed) await expect(run).resolves.toBe("observed");
    else await expect(run).rejects.toThrow("Unverified");
    expect(post).toHaveBeenCalledOnce();
  }
});
it("requires a valid source and confirms the selected single submission", async () => {
  for (const link of [
    "file:///secret",
    "https://me:secret@example.test",
    "https://example.test/?token=private",
    "magnet:?bad",
    "https://safe.test\nfile:///secret",
  ])
    expect(sourceLink(link)).toBeUndefined();
  const url = "https://example.test/demo.iso";
  const write = vi.fn(async () => ({
    ok: true,
    engine: "aria2",
    submitted: 1,
  }));
  const result = await applyDownload(
    async (path, method, body) => {
      if (method === "POST") {
        expect(body).toEqual({ urls: [url], engine: "aria2" });
        return write();
      }
      return path === "/v1/settings/integrations"
        ? { revision: "first" }
        : sample;
    },
    initial,
    { action: "add", url, engine: "aria2" },
    ready
  );
  expect(result).toBe("submitted");
  expect(write).toHaveBeenCalledOnce();
});
