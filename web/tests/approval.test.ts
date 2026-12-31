import { expect, it } from "vitest";
import { decisionFor, mainApproval } from "../admin/pages/chat/approval.ts";

const request = {
  sessionId: "thebe-main",
  id: crypto.randomUUID(),
  toolName: "mcp__episodes__apply",
  risk: "high",
  input: { title: "万神殿", season: 1, episode: 7 },
};

it("shows the episode identity without the private selection handle", () => {
  const selection = crypto.randomUUID();
  const input = { ...request.input, selection };
  const shown = mainApproval({
    ...request,
    input,
    argsSummary: JSON.stringify(input),
  });
  expect(shown).toEqual({
    kind: "episode",
    id: request.id,
    toolName: request.toolName,
    highRisk: true,
    ...request.input,
  });
});

it("keeps approval and denial scoped to a single request", () => {
  const shown = mainApproval(request)!;
  for (const response of ["allow", "deny"] as const) {
    expect(decisionFor(shown, request, response)).toEqual({
      path: "/v1/session/thebe-main/permission/" + request.id,
      body: { response, remember: false, rememberScope: "request" },
    });
  }
});

it("rejects expired, replaced, changed and unrelated approvals before writing", () => {
  const shown = mainApproval(request)!;
  for (const pending of [
    undefined,
    { ...request, id: crypto.randomUUID() },
    { ...request, sessionId: crypto.randomUUID() },
    { ...request, input: { ...request.input, episode: 8 } },
    { ...request, input: { ...request.input, alternate: true } },
  ]) {
    expect(() => decisionFor(shown, pending, "allow")).toThrow();
  }
});

it("keeps MCP connection details separate from ordinary tool summaries", () => {
  const input = { name: "episodes", url: "http://episodes:9082/mcp" };
  expect(
    mainApproval({ ...request, toolName: "mcp_connect", input })
  ).toMatchObject({ kind: "connect", ...input });
  expect(mainApproval({ ...request, toolName: "mcp_connect" })).toBeUndefined();
  const argsSummary = JSON.stringify(request.input);
  expect(
    mainApproval({
      ...request,
      toolName: "mcp__episodes__preview",
      argsSummary,
    })
  ).toMatchObject({ kind: "tool", summary: argsSummary });
});
