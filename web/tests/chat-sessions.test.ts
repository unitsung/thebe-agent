import { afterEach, expect, it, vi } from "vitest";
import { AdminApiError } from "../admin/shared/api.ts";
import { decideOnce, mainApproval } from "../admin/pages/chat/approval.ts";
import {
  chatRows,
  historyPage,
  mainId,
  sendPath,
  sessionPath,
} from "../admin/pages/chat/sessions/core.ts";
import { chatMemory } from "../admin/pages/chat/sessions/memory.ts";

const first = "thebe-chat-" + "1".repeat(32);
const second = "thebe-chat-" + "2".repeat(32);
afterEach(() => vi.unstubAllGlobals());

it("retains distinct unsent drafts only for the same login", () => {
  const login = {};
  const state = chatMemory(login);
  const a = state.create();
  const b = state.create();
  expect(a).not.toBe(b);
  expect(sessionPath(a)).toBe("/v1/session/" + a);
  for (const id of [a, b, mainId]) state.forId(id).draft = { text: id };
  expect(chatMemory(login).forId(a).draft.text).toBe(a);
  expect(chatMemory(login).forId(b).draft.text).toBe(b);
  expect(chatMemory(login).forId(mainId).draft.text).toBe(mainId);
  expect(chatMemory({}).forId(a).draft.text).toBe("");
});

it("requires fresh capability evidence before addressing a new thread, and rejects unrelated sessions", async () => {
  const api = vi.fn(async () => {
    throw new AdminApiError(404, "Missing");
  });
  const probe = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { id: mainId },
        { headers: { "X-Thebe-Chat-Threads": "1" } }
      )
    )
    .mockResolvedValueOnce(Response.json({ id: mainId }));
  vi.stubGlobal("fetch", probe);
  const signal = new AbortController().signal;
  await expect(sendPath(api, "token", first, true, signal)).resolves.toBe(
    "/v1/main-session/messages?conversation=" + first
  );
  await expect(sendPath(api, "token", first, true, signal)).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
  const ids = [
    first,
    second,
    "thebe-im-" + "3".repeat(32),
    "fork-id",
    first + "/..",
  ];
  expect(
    chatRows(ids.map((thebeSessionId) => ({ thebeSessionId }))).map(
      (row) => row.id
    )
  ).toEqual([first, second]);
  for (const id of ids.slice(2)) expect(() => sessionPath(id)).toThrow();
});

it("does not send while another client is active, after cancellation or if inspection fails", async () => {
  const controller = new AbortController();
  const ready = { id: mainId, initialized: false };
  const api = vi
    .fn()
    .mockResolvedValueOnce({
      id: mainId,
      session: { thebeSessionId: mainId, streaming: true },
    })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(ready);
  const path = () => sendPath(api, "token", mainId, false, controller.signal);
  await expect(path()).rejects.toThrow("Session busy");
  await expect(path()).rejects.toThrow("offline");
  await expect(path()).resolves.toBe("/v1/main-session/messages");
  controller.abort();
  await expect(path()).rejects.toThrow();
  expect(api.mock.calls.every((args) => args.length === 1)).toBe(true);
});

it("reads later transcript pages, excludes tool payloads and searches only this conversation", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({
      messages: [
        { id: "start", role: "user", text: "hello" },
        { id: "a/b", role: "tool", text: "private hello" },
      ],
      hasMore: true,
    })
    .mockResolvedValueOnce({
      messages: [
        { id: "end", role: "assistant", text: "Hello", thinking: "private" },
      ],
      hasMore: false,
    });
  const page = await historyPage(api, first, "HELLO");
  expect(page.messages).toEqual([
    { id: "start", role: "user", text: "hello" },
    { id: "end", role: "assistant", text: "Hello" },
  ]);
  expect(api.mock.calls).toEqual([
    ["/v1/session/" + first + "/message?limit=500"],
    ["/v1/session/" + first + "/message?limit=500&after=a%2Fb"],
  ]);
});

it("rejects an approval moved to a different chat and denies only a matching pending request", async () => {
  const request = {
    id: "request",
    sessionId: first,
    toolName: "read",
    argsSummary: "summary",
  };
  const shown = mainApproval(request, first)!;
  expect(mainApproval(request, second)).toBeUndefined();
  const api = vi
    .fn()
    .mockResolvedValueOnce({ ...request, sessionId: second })
    .mockResolvedValueOnce(request)
    .mockResolvedValue({ ok: true });
  await expect(decideOnce(api, shown, "allow")).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
  await decideOnce(api, shown, "deny");
  expect(api).toHaveBeenLastCalledWith(
    "/v1/session/" + first + "/permission/request",
    "POST",
    { response: "deny", remember: false, rememberScope: "request" }
  );
});
