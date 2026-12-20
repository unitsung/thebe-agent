import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createThebeHttpHandler } from "./handler.ts";
import {
  createDeviceToken,
  createTokenVerifier,
  readDeviceTokens,
  tokenFilePath,
} from "./token-store.ts";

const folders: string[] = [];
afterEach(() => {
  for (const path of folders.splice(0))
    rmSync(path, { recursive: true, force: true });
});
const credentials = { username: "home", password: "many words to remember" };
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "thebe-access-"));
  folders.push(dir);
  let time = Date.now();
  const owner = "test-owner";
  writeFileSync(tokenFilePath(dir), owner);
  const open = () =>
    createThebeHttpHandler({
      version: "test",
      token: createTokenVerifier({ configDir: dir, env: {} }),
      access: {
        dir,
        owner: () => readFileSync(tokenFilePath(dir), "utf8"),
        now: () => time,
      },
    });
  let server = open();
  const call = (name: string, token = "", body?: object, origin?: string) =>
    server.handle(
      new Request(
        "https://test.local/v1/" +
          (name === "health" ? name : "access" + (name ? "/" + name : "")),
        {
          method: body ? "POST" : "GET",
          headers: {
            "content-type": "application/json",
            "X-Thebe-Token": token,
            ...(origin ? { origin } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        }
      )
    );
  return {
    dir,
    owner,
    call,
    advance: (ms: number) => (time += ms),
    restart: () => {
      server = open();
    },
  };
}

describe("Agent owner access", () => {
  it("persists a password verifier, limits login and closes a session on logout, timeout and restart", async () => {
    const { dir, owner, call, advance, restart } = fixture();
    expect((await call("account", "", credentials)).status).toBe(401);
    expect(
      (await call("account", owner, credentials, "https://other.local")).status
    ).toBe(403);
    expect(
      (await call("account", owner, { ...credentials, password: "tiny" }))
        .status
    ).toBe(400);
    expect((await call("account", owner, credentials)).status).toBe(200);
    expect(readFileSync(join(dir, "web-account.json"), "utf8")).not.toContain(
      credentials.password
    );
    restart();
    expect(
      (await call("login", "", { ...credentials, password: "wrong" })).status
    ).toBe(401);
    const login = async () => {
      const res = await call("login", "", credentials);
      expect(res.status).toBe(200);
      return ((await res.json()) as { token: string }).token;
    };
    const session = await login();
    expect((await call("health", session)).status).toBe(200);
    expect((await call("account", session, credentials)).status).toBe(403);
    expect((await call("logout", session, {})).status).toBe(200);
    expect((await call("health", session)).status).toBe(401);
    const another = await login();
    advance(8 * 3600000);
    expect((await call("health", another)).status).toBe(401);
    const last = await login();
    restart();
    expect((await call("health", last)).status).toBe(401);
  }, 15000);

  it("issues one revocable device key across simultaneous scans and rejects device enrollment by that key", async () => {
    const { call, owner, dir, restart } = fixture();
    await call("account", owner, credentials);
    const session = (
      (await (await call("login", "", credentials)).json()) as { token: string }
    ).token;
    const invite = await call("invite", session, {});
    expect(invite.headers.get("cache-control")).toBe("no-store");
    const { code } = (await invite.json()) as { code: string };
    expect(code).toMatch(/^[a-f0-9]{64}$/);
    const results = await Promise.all([
      call("redeem", "", { code }),
      call("redeem", "", { code }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    const token = (
      (await results.find((r) => r.ok)!.json()) as { token: string }
    ).token;
    expect(token).not.toBe(owner);
    expect(readDeviceTokens(dir)).toHaveLength(1);
    restart();
    expect((await call("health", token)).status).toBe(200);
    expect((await call("invite", token, {})).status).toBe(403);
    expect((await call("account", token, credentials)).status).toBe(403);
    const listing = (await (await call("", owner)).json()) as {
      devices: { name: string }[];
    };
    expect(JSON.stringify(listing)).not.toContain(token);
    expect(
      (await call("revoke", owner, { name: listing.devices[0]!.name })).status
    ).toBe(200);
    expect((await call("health", token)).status).toBe(401);
    expect((await call("health", owner)).status).toBe(200);
  });
  it("rejects expired, cancelled, replaced and pre-rotation codes", async () => {
    const { call, owner, advance, dir } = fixture();
    const issue = async () =>
      ((await (await call("invite", owner, {})).json()) as { code: string })
        .code;
    const expired = await issue();
    advance(120000);
    expect((await call("redeem", "", { code: expired })).status).toBe(410);
    const old = await issue();
    const code = await issue();
    expect((await call("redeem", "", { code: old })).status).toBe(410);
    await call("cancel", owner, {});
    expect((await call("redeem", "", { code })).status).toBe(410);
    const another = await issue();
    writeFileSync(tokenFilePath(dir), "the-owner-changed");
    expect((await call("redeem", "", { code: another })).status).toBe(410);
    expect(readDeviceTokens(dir)).toHaveLength(0);
  });
  it("keeps scoped tokens out of account management and throttles failed public requests", async () => {
    const { dir, call } = fixture();
    const scoped = createDeviceToken({
      configDir: dir,
      name: "observer",
      scope: "mcp:read",
    });
    if (!scoped.ok) throw new Error(scoped.reason);
    expect((await call("invite", scoped.token, {})).status).toBe(403);
    for (let i = 0; i < 6; i++)
      expect((await call("login", "", credentials)).status).toBe(401);
    expect((await call("login", "", credentials)).status).toBe(429);
  });
});
