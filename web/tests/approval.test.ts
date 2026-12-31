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

it("distinguishes Mediary movies and full seasons without exposing the selection", () => {
  const movie = { query: "月球旅行记", type: "movie", tmdbId: 775 };
  const season = { query: "Sample", type: "tv", tmdbId: 42, season: 1 };
  const pending = (input: Record<string, unknown>) => ({
    ...request,
    toolName: "mcp__mediary__acquire",
    input: { drive: "quark", ...input, selection: crypto.randomUUID() },
  });
  for (const work of [movie, season]) {
    const current = pending(work);
    const shown = mainApproval(current)!;
    expect(shown).toMatchObject({ kind: "mediary", drive: "quark", ...work });
    expect(() =>
      decisionFor(shown, pending({ ...work, drive: "115" }), "allow")
    ).toThrow();
    expect(shown).not.toHaveProperty("selection");
    expect(decisionFor(shown, current, "deny").body.remember).toBe(false);
    expect(() =>
      decisionFor(shown, pending({ ...season, season: 2 }), "allow")
    ).toThrow();
  }
  expect(mainApproval(pending({ ...season, episode: 7 }))).toBeUndefined();
  expect(
    mainApproval(pending({ ...season, season: undefined }))
  ).toBeUndefined();
});

it("binds movie publication to a year and distinguishes resuming from ordering", () => {
  const input = { query: "Sample", tmdbId: 775, drive: "quark", year: 1902 };
  const order = {
    ...request,
    toolName: "mcp__mediary__movie_order",
    input: { ...input, selection: crypto.randomUUID() },
  };
  const resume = { ...request, toolName: "mcp__mediary__movie_resume", input };
  const shown = mainApproval(order)!;
  expect(shown).toMatchObject({ ...input, resume: false });
  expect(shown).not.toHaveProperty("selection");
  expect(mainApproval(resume)).toMatchObject({ ...input, resume: true });
  expect(() => decisionFor(shown, resume, "allow")).toThrow();
  expect(() =>
    decisionFor(
      shown,
      { ...order, input: { ...order.input, year: 1903 } },
      "allow"
    )
  ).toThrow();
  expect(mainApproval({ ...resume, input: order.input })).toBeUndefined();
  expect(
    mainApproval({ ...order, input: { ...order.input, year: 0 } })
  ).toBeUndefined();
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

it("scopes subtitle decisions to the previewed source and cue count", () => {
  const input = {
    ...request.input,
    sourceId: "mediasource_12",
    width: 1920,
    cues: 347,
    selection: crypto.randomUUID(),
  };
  const pending = {
    ...request,
    toolName: "mcp__episodes__subtitle_apply",
    input,
  };
  const shown = mainApproval(pending)!;
  expect(shown).toMatchObject({
    kind: "subtitle",
    sourceId: input.sourceId,
    cues: 347,
    width: 1920,
  });
  expect(shown).not.toHaveProperty("selection");
  expect(decisionFor(shown, pending, "deny").body).toMatchObject({
    response: "deny",
    remember: false,
  });
  for (const change of [
    { sourceId: "mediasource_13" },
    { cues: 348 },
    { width: 3840 },
  ])
    expect(() =>
      decisionFor(
        shown,
        { ...pending, input: { ...input, ...change } },
        "allow"
      )
    ).toThrow();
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
