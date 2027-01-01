import { it, expect, vi } from "vitest";
import {
  fileClient,
  folderPath,
} from "../admin/pages/resources/files-client.ts";
it("only accepts one folder name below the displayed path", () => {
  for (const bad of ["..", "/root", "x/y", "a\\b", ".", "a\nfile"])
    expect(folderPath("/", bad)).toBeUndefined();
  expect(folderPath("/a", "b")).toBe("/a/b");
});
it("sends only confirmed revisions and requires an exact removal receipt", async () => {
  const api = vi.fn(async () => ({ ok: true, removed: ["other"] }));
  const client = fileClient(api, "");
  const entry = { path: "/a", name: "a", isDirectory: false, size: 3 };
  await expect(client.removeFiles("outputs", "/", [entry])).rejects.toThrow();
  expect(api).not.toHaveBeenCalled();
  await expect(
    client.removeFiles("outputs", "/", [{ ...entry, revision: "one" }])
  ).rejects.toThrow();
  expect(api).toHaveBeenCalledWith("/v1/files", "DELETE", {
    dir: "/",
    backend: "outputs",
    names: ["a"],
    recursive: false,
    expected: [{ name: "a", revision: "one" }],
  });
});
it("does not show a stale preview from another path", async () => {
  const client = fileClient(
    async () => ({ backend: "outputs", path: "/wrong", content: "hidden" }),
    ""
  );
  await expect(
    client.readFileText("outputs", {
      name: "one",
      path: "/one",
      isDirectory: false,
      size: 1,
    })
  ).rejects.toThrow();
});
