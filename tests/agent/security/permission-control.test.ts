import { describe, expect, it, vi } from "vitest";
import type { PermissionRequest } from "../../../src/agent/runtime/interface.ts";
import { mandateAllows } from "../../../src/agent/orchestration/tickets/mandate.ts";

const RESTART = "container_restart";
import type { TicketMandate } from "../../../src/agent/orchestration/tickets/types.ts";
import { createPermissionControl } from "../../../src/agent/security/permission-control.ts";

const request = (toolName: string): PermissionRequest => ({
  permissionId: "p1",
  toolName,
  toolCallId: "c1",
  args: { name: "emby" },
});

function control(
  mandates: Record<string, Pick<TicketMandate, "scope">>,
  unattended: string[] = [],
  refusals: Record<string, string> = {},
  review?: Parameters<typeof createPermissionControl>[0]["review"],
  fullAccessSession?: string
) {
  return createPermissionControl({
    review,
    sessionMode: (id) =>
      id && id === fullAccessSession ? "bypassPermissions" : undefined,
    initialMode: "manual",
    autoApprove: async (req) => req.toolName === "write",
    // The workspace policy asks about every tool that is not a read in the workspace.
    preflight: async () => "ask" as const,
    workspaceReadTools: ["read", "ls", "find", "grep"],
    lookupRemembered: async () => undefined,
    active: () => undefined,
    openedSessions: new Map(),
    lookup: async () => {
      throw new Error("unused");
    },
    persist: async () => {},
    touchMeta: (meta) => meta,
    mandateAllows: async (sessionId, req) =>
      mandateAllows(mandates[sessionId] as never, req.toolName, req.args),
    unattended: async (sessionId) => unattended.includes(sessionId),
    mandateRefusal: async (sessionId) =>
      refusals[sessionId] ?? `${sessionId} refused the request`,
  });
}

describe("permission modes", () => {
  it("does not auto-approve edits outside an unattended mandate", async () => {
    const permissions = control({ job: { scope: [] } }, ["job"]);
    permissions.setPermissionMode("acceptEdits");
    expect(
      await permissions.permissionHandler("job").preflight(request("write"))
    ).toBe("deny");
    expect(
      await permissions.permissionHandler("chat").preflight(request("write"))
    ).toBe("allow");
  });
  it("reviews each Auto call and never promotes an earlier decision to a standing grant", async () => {
    const permissions = control({}, [], {}, async (_, call) =>
      call.toolName === "mcp_connect" ? "allow" : "ask"
    );
    const handler = permissions.permissionHandler("chat");
    const connect = { ...request("mcp_connect"), noRemember: true };
    expect(await handler.preflight(connect)).toBe("ask");
    permissions.setPermissionMode("auto");
    expect(await handler.preflight(connect)).toBe("allow");
    expect(await handler.preflight(request("bash"))).toBe("ask");
    expect(await handler.preflight({ ...connect, oneShot: true })).toBe("ask");
    permissions.setPermissionMode("bypassPermissions");
    expect(await handler.preflight(request("bash"))).toBe("ask");
  });

  it("asks on review failure and cannot expand an unattended Ticket's scope", async () => {
    const permissions = control(
      { job: { scope: ["container:write"] } },
      ["job"],
      {},
      async (_, call) => {
        if (call.toolName === "write") throw new Error("offline");
        return "allow";
      }
    );
    permissions.setPermissionMode("auto");
    expect(
      await permissions.permissionHandler("chat").preflight(request("write"))
    ).toBe("ask");
    const job = permissions.permissionHandler("job");
    expect(await job.preflight(request(RESTART))).toBe("allow");
    expect(await job.preflight(request("bash"))).toBe("deny");
  });
});

describe("a write inside a Ticket's Mandate", () => {
  const covered = { scope: ["container:write"] };

  it("is allowed without asking, in the session of the Ticket that covers it", async () => {
    const permissions = control({ goal1: covered });
    const handler = permissions.permissionHandler("goal1");
    expect(await handler.preflight(request(RESTART))).toBe("allow");
  });

  it("is asked about, or refused at once when nobody is there, in a session whose Ticket does not cover it", async () => {
    const permissions = control({
      goal1: covered,
      goal2: { scope: [] },
      goal3: { scope: ["download:write"] },
    });
    // No Ticket at all: an ordinary session asks the person.
    expect(
      await permissions.permissionHandler("chat").preflight(request(RESTART))
    ).toBe("ask");
    expect(
      await permissions.permissionHandler("goal2").preflight(request(RESTART))
    ).toBe("ask");
    expect(
      await permissions.permissionHandler("goal3").preflight(request(RESTART))
    ).toBe("ask");
    // An unattended run does not wait for an answer that will not come: it is refused, so the work fails fast.
    permissions.nonInteractiveRuns.add("goal2");
    expect(
      await permissions.permissionHandler("goal2").preflight(request(RESTART))
    ).toBe("deny");
  });

  it("covers any call on the service the scope names, and nothing on another service, without a service, or irreversible", async () => {
    const permissions = control({ goal1: covered });
    const handler = permissions.permissionHandler("goal1");
    const ask = (toolName: string, args: unknown = {}) =>
      handler.preflight({ ...request(toolName), args });
    expect(await ask("container_restart", { name: "emby" })).toBe("allow");
    for (const tool of [
      // Stopping what the Ticket only asked to restart is not covered by its Mandate.
      "container_stop",
      "bash",
      "edit",
      "write",
      "download_add",
      "navidrome_playlist_update",
    ]) {
      expect(await ask(tool), tool).toBe("ask");
    }
    const downloads = control({
      goal1: { scope: ["download:write"] },
    }).permissionHandler("goal1");
    expect(
      await downloads.preflight({
        ...request("download_delete"),
        args: { deleteFiles: false },
      })
    ).toBe("allow");
    expect(
      await downloads.preflight({
        ...request("download_delete"),
        args: { deleteFiles: true },
      })
    ).toBe("ask");
  });

  it("refuses at once, rather than waiting, what the Ticket of an unattended session does not cover", async () => {
    // A Ticket Eval accepted on its own has nobody watching it: not even a nonInteractive flag is needed.
    const permissions = control({ goal1: covered }, ["goal1"]);
    const handler = permissions.permissionHandler("goal1");
    expect(await handler.preflight(request(RESTART))).toBe("allow");
    expect(await handler.preflight(request("bash"))).toBe("deny");
    expect(await handler.request({ ...request("bash") })).toBe("deny");
    // A person's own session still gets asked.
    expect(
      await control({ goal1: covered })
        .permissionHandler("goal1")
        .preflight(request("bash"))
    ).toBe("ask");
  });

  it("does not turn an unattended run's refusal of everything else into a yes", async () => {
    const permissions = control({ goal1: covered });
    permissions.nonInteractiveRuns.add("goal1");
    const handler = permissions.permissionHandler("goal1");
    expect(await handler.preflight(request("bash"))).toBe("deny");
    expect(await handler.preflight(request(RESTART))).toBe("allow");
  });

  it("keeps the Mandate in force for an unattended Ticket under bypass", async () => {
    const permissions = control({ goal1: covered }, ["goal1"]);
    permissions.setPermissionMode("bypassPermissions");
    const handler = permissions.permissionHandler("goal1");
    // The write the Ticket authorises still runs without asking...
    expect(await handler.preflight(request(RESTART))).toBe("allow");
    // ...but bypass does not hand an eval-created executor authority its Mandate never gave it.
    expect(await handler.preflight(request("bash"))).toBe("deny");
    expect(await handler.request({ ...request("bash") })).toBe("deny");
    expect(permissions.takeMandateDenial("goal1")).toMatchObject({
      toolName: "bash",
    });
  });

  it("keeps bypass for the person's own interactive session", async () => {
    const permissions = control({}, [], {}, undefined, "chat");
    const handler = permissions.permissionHandler("chat");
    expect(await handler.preflight(request("bash"))).toBe("allow");
    expect(await handler.request({ ...request("bash") })).toBe("allow");
  });

  it("keeps a background turn under bypass to its Ticket's Mandate", async () => {
    const permissions = control({ goal1: covered });
    permissions.setPermissionMode("bypassPermissions");
    permissions.nonInteractiveRuns.add("goal1");
    const handler = permissions.permissionHandler("goal1");
    expect(await handler.preflight(request(RESTART))).toBe("allow");
    expect(await handler.preflight(request("bash"))).toBe("deny");
  });

  it("keeps the first Mandate refusal for the Goal to turn into a blocker", async () => {
    const permissions = control({ goal1: covered }, ["goal1"], {
      goal1: "radarr is outside this Ticket's Mandate.",
    });
    const handler = permissions.permissionHandler("goal1");
    expect(await handler.preflight(request("radarr_restart"))).toBe("deny");
    expect(await handler.preflight(request("navidrome_restart"))).toBe("deny");
    expect(permissions.takeMandateDenial("goal1")).toMatchObject({
      toolName: "radarr_restart",
      detail: "radarr is outside this Ticket's Mandate.",
    });
    expect(permissions.takeMandateDenial("goal1")).toBeUndefined();
  });

  it("asks before allowing out-of-workspace reads in plan mode instead of auto-allowing", async () => {
    const permissions = createPermissionControl({
      initialMode: "plan",
      preflight: async () => "ask" as const,
      workspaceReadTools: ["read", "ls", "find", "grep"],
      lookupRemembered: async () => undefined,
      active: () => undefined,
      openedSessions: new Map(),
      lookup: async () => {
        throw new Error("unused");
      },
      persist: async () => {},
      touchMeta: (meta) => meta,
    });
    const handler = permissions.permissionHandler("chat");
    const outsideRead: PermissionRequest = {
      permissionId: "p-outside-read",
      toolName: "read",
      toolCallId: "c-outside-read",
      args: { path: "/etc/passwd" },
    };

    expect(await handler.preflight(outsideRead)).toBe("ask");
    const pendingPromise = handler.request(outsideRead);
    await vi.waitFor(() => {
      expect(permissions.hasPendingFor("chat")).toBe(true);
    });
    await permissions.resolvePermission("chat", "p-outside-read", {
      response: "deny",
    });
    expect(await pendingPromise).toBe("deny");
  });

  it("holds unattended sessions to their Mandate even with remembered allow rules", async () => {
    const permissions = createPermissionControl({
      initialMode: "manual",
      preflight: async () => "ask" as const,
      workspaceReadTools: ["read", "ls", "find", "grep"],
      lookupRemembered: async () => ({ "*": "allow", bash: "allow" }),
      active: () => undefined,
      openedSessions: new Map(),
      lookup: async () => {
        throw new Error("unused");
      },
      persist: async () => {},
      touchMeta: (meta) => meta,
      mandateAllows: async (_sessionId, req) =>
        mandateAllows(
          { scope: ["container:write"] } as never,
          req.toolName,
          req.args
        ),
      unattended: async (sessionId) => sessionId === "goal1",
    });
    const handler = permissions.permissionHandler("goal1");

    expect(await handler.preflight(request(RESTART))).toBe("allow");
    expect(await handler.preflight(request("bash"))).toBe("deny");
    expect(await handler.request(request("bash"))).toBe("deny");
  });

  it("does not inherit parent remembered allow rules into scoped subagents", async () => {
    const permissions = createPermissionControl({
      initialMode: "manual",
      preflight: async () => "ask" as const,
      workspaceReadTools: ["read", "ls", "find", "grep"],
      lookupRemembered: async (sessionId) =>
        sessionId === "parent"
          ? { "*": "allow", bash: "allow", edit: "deny" }
          : undefined,
      active: () => undefined,
      openedSessions: new Map(),
      lookup: async () => {
        throw new Error("unused");
      },
      persist: async () => {},
      touchMeta: (meta) => meta,
    });
    const subagentHandler = permissions.permissionHandler(
      "parent",
      () => "subagent-1"
    );

    expect(await subagentHandler.preflight(request("bash"))).toBe("ask");
    expect(await subagentHandler.preflight(request("edit"))).toBe("deny");
  });
});
