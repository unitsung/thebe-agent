import { afterEach, expect, it, vi } from "vitest";
import {
  chatCapabilities,
  chatRows,
  mainId,
  sessionPath,
} from "../admin/pages/chat/sessions/core.ts";
import { chatMemory } from "../admin/pages/chat/sessions/memory.ts";
import {
  manageChat,
  validTitle,
  type ChatAction,
} from "../admin/pages/chat/sessions/management.ts";

const first = "thebe-chat-" + "1".repeat(32);
const second = "thebe-chat-" + "2".repeat(32);
const idle = { thebeSessionId: first, streaming: false };

function setup() {
  const headers = {
    "X-Thebe-Chat-Threads": "1",
    "X-Thebe-Chat-Management": "1",
  };
  const probe = vi.fn(async () =>
    Response.json({ id: mainId, chatTurns: true }, { headers })
  );
  vi.stubGlobal("fetch", probe);
  const controller = new AbortController();
  const book = chatMemory({});
  const api = vi.fn().mockResolvedValue(idle);
  const run = (action: ChatAction, id = first) =>
    manageChat(api, "token", book, id, action, controller.signal);
  return { probe, controller, book, api, run };
}
afterEach(() => vi.unstubAllGlobals());

it("retains the newest chat metadata, sorts pins before recency and separates archived chats", () => {
  const rows = chatRows([
    { ...idle, lastActiveAt: "2024-01-01", title: "old" },
    { ...idle, lastActiveAt: "2024-01-03", title: "recent", archived: true },
    { thebeSessionId: second, lastActiveAt: "2024-01-02", pinned: true },
    { thebeSessionId: "thebe-im-other", pinned: true },
  ]);
  expect(rows.map((row) => row.id)).toEqual([second, first]);
  expect(rows.filter((row) => row.archived).map((row) => row.title)).toEqual([
    "recent",
  ]);
});

it("rechecks management support on every write and refuses protected, cancelled or busy chats", async () => {
  const { probe, api, run, controller } = setup();
  const remove = { kind: "delete" } as const;
  expect((await chatCapabilities("token", controller.signal)).turns).toBe(true);
  probe.mockResolvedValueOnce(
    Response.json({ id: mainId }, { headers: { "X-Thebe-Chat-Threads": "1" } })
  );
  await expect(run(remove)).rejects.toThrow("Incompatible");
  await expect(run(remove, mainId)).rejects.toThrow();
  await expect(run(remove, "thebe-im-other")).rejects.toThrow();
  api.mockResolvedValueOnce({ ...idle, status: "awaiting_permission" });
  await expect(run(remove)).rejects.toThrow("busy");
  controller.abort();
  await expect(run(remove)).rejects.toThrow();
  expect(api.mock.calls).toEqual([[sessionPath(first)]]);
});

it("sends single-field updates and checks the returned target and value", async () => {
  const { run, api } = setup();
  expect(validTitle("🙂".repeat(80))).toBe(true);
  for (const value of ["  ", "a\nb", "x\u202ey", "a".repeat(81)])
    await expect(run({ kind: "title", value })).rejects.toThrow("title");
  for (const action of [
    { kind: "title", value: "  name " },
    { kind: "pinned", value: true },
    { kind: "archived", value: false },
  ] as const) {
    const patch = {
      [action.kind]: action.kind === "title" ? "name" : action.value,
    };
    api
      .mockResolvedValueOnce(idle)
      .mockResolvedValueOnce({ ...idle, ...patch });
    await run(action);
    expect(api).toHaveBeenLastCalledWith(sessionPath(first), "PATCH", patch);
  }
  api
    .mockResolvedValueOnce(idle)
    .mockResolvedValueOnce({ thebeSessionId: second, pinned: true });
  await expect(run({ kind: "pinned", value: true })).rejects.toThrow(
    "Incompatible"
  );
});

it("forks only to a fresh independent child of the requested source", async () => {
  const { run, api } = setup();
  for (const id of [mainId, first]) {
    api
      .mockResolvedValueOnce(
        id === mainId
          ? { session: { thebeSessionId: id, streaming: false } }
          : idle
      )
      .mockResolvedValueOnce({
        thebeSessionId: second,
        parentThebeSessionId: id,
      });
    expect(await run({ kind: "fork" }, id)).toBe(second);
    expect(api).toHaveBeenLastCalledWith(sessionPath(id) + "/fork", "POST", {
      mode: "chat",
    });
  }
  api.mockResolvedValueOnce(idle).mockResolvedValueOnce({
    thebeSessionId: second,
    parentThebeSessionId: mainId,
  });
  await expect(run({ kind: "fork" })).rejects.toThrow("Incompatible");
});

it("prevents duplicate deletion and clears just the confirmed chat and draft", async () => {
  const { run, api, book } = setup();
  book.selected = first;
  book.forId(first).draft.text = "keep until confirmed";
  book.forId(second).draft.text = "other";
  api.mockResolvedValueOnce(idle).mockRejectedValueOnce(new Error("offline"));
  await expect(run({ kind: "delete" })).rejects.toThrow("offline");
  expect(book.forId(first).draft.text).toBe("keep until confirmed");
  api.mockResolvedValueOnce(idle).mockResolvedValueOnce({ ok: true });
  const deletion = run({ kind: "delete" });
  await expect(run({ kind: "delete" })).rejects.toThrow("busy");
  await deletion;
  expect(api).toHaveBeenLastCalledWith(sessionPath(first), "DELETE");
  expect(book.chats.has(first)).toBe(false);
  expect(book.selected).toBe(mainId);
  expect(book.forId(second).draft.text).toBe("other");
  const local = book.create();
  api.mockClear();
  await run({ kind: "discard" }, local);
  expect(api).not.toHaveBeenCalled();
  expect(book.chats.has(local)).toBe(false);
});
