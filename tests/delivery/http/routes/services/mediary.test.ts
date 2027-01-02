import { describe, expect, it } from "vitest";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { MediaryAdapter } from "../../../../../src/plugins/integrations/personal/mediary.ts";
import { createThebeHttpContext } from "../../../../../src/delivery/http/context.ts";
import { handlePersonalRoutes } from "../../../../../src/delivery/http/routes/services/personal.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function run(fetchImpl: typeof fetch, path: string, init?: RequestInit) {
  const app = createThebeApp({
    runtime: createFakeRuntime().runtime,
    provider: {} as never,
  });
  return handlePersonalRoutes(
    createThebeHttpContext(new Request("http://core.local" + path, init), {
      version: "test",
      agent: app.agent,
    }),
    {
      mediary: new MediaryAdapter({
        baseUrl: "http://mediary.local:3000",
        token: "agent-token",
        password: "pw-" + path,
        fetch: fetchImpl,
      }),
    }
  );
}

describe("Mediary routes", () => {
  it("signs in only when asked and returns poster file names", async () => {
    const calls: string[] = [];
    const response = await run(async (input, init) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname === "/api/auth/login") {
        return new Response("{}", {
          headers: { "set-cookie": "mt_session=abc; Path=/; HttpOnly" },
        });
      }
      if (!new Headers(init?.headers).get("cookie")) return json({}, 401);
      return json({
        external: [
          {
            tmdbId: 7,
            title: "Dune",
            year: 2021,
            mediaType: "movie",
            posterPath: "/abc123.jpg",
            actionDisabled: false,
          },
        ],
      });
    }, "/v1/personal/mediary/search?q=dune");
    expect(calls).toEqual(["/api/search", "/api/auth/login", "/api/search"]);
    expect(await response!.json()).toMatchObject({
      items: [{ tmdbId: 7, poster: "abc123.jpg", orderable: true }],
    });
  });

  it("groups library seasons and reads artwork from each title", async () => {
    const response = await run(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/agent/library") {
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer agent-token"
        );
        const season = (seasonNumber: number, missingAired: number[]) => ({
          tmdbId: 9,
          title: "Frieren",
          type: "tv",
          seasonNumber,
          obtainedCount: 2,
          missingAired,
        });
        return json({ items: [season(1, []), season(2, [3])] });
      }
      return json({ posterPath: "/poster9.jpg" });
    }, "/v1/personal/mediary/library");
    expect(await response!.json()).toMatchObject({
      items: [{ poster: "poster9.jpg", seasons: [1, 2], status: "缺 1 集" }],
    });
  });

  it("refuses poster paths outside the image proxy", async () => {
    const response = await run(async () => {
      throw new Error("must not be requested");
    }, "/v1/personal/mediary/poster/original/abc.jpg");
    expect(response!.status).toBe(404);
  });

  it("does not report a 巡影 credential failure as a Core sign-out", async () => {
    const response = await run(
      async () => json({}, 401),
      "/v1/personal/mediary/library"
    );
    expect(response!.status).toBe(424);
  });

  it("orders a title with the agent token", async () => {
    let sent: unknown;
    const response = await run(
      async (_input, init) => {
        sent = JSON.parse(String(init?.body));
        return json({ status: "requested", message: "已下单" }, 202);
      },
      "/v1/personal/mediary/acquire",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tmdbId: 7, type: "movie", title: "Dune" }),
      }
    );
    expect(sent).toEqual({ query: "Dune", tmdbId: 7, type: "movie" });
    expect(await response!.json()).toMatchObject({ message: "已下单" });
  });
});
