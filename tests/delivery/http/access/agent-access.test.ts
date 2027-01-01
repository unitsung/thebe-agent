import {
  existsSync,
  statSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareInitialWebAccount } from "../../../../src/delivery/http/access/agent-access.ts";
import { createThebeHttpHandler } from "../../../../src/delivery/http/handler.ts";
import {
  createDeviceToken,
  createTokenVerifier,
  readDeviceTokens,
  tokenFilePath,
} from "../../../../src/delivery/http/access/token-store.ts";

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
        directories: {
          workspace: "/work",
          outputs: "/files",
          agent: "/agent",
          sessions: "/sessions",
          store: "/store",
        },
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

it("requires a Web session and current password and revokes all sessions on change", async () => {
  const { owner, call, restart } = fixture();
  await call("account", owner, credentials);
  const login = async () =>
    ((await (await call("login", "", credentials)).json()) as { token: string })
      .token;
  const first = await login();
  const second = await login();
  const body = {
    password: credentials.password,
    newPassword: "my other passphrase",
  };
  expect((await call("password", "", body)).status).toBe(401);
  expect((await call("password", owner, body)).status).toBe(403);
  expect(
    (await call("password", first, { ...body, password: "wrong" })).status
  ).toBe(400);
  expect(
    (await call("password", first, { ...body, newPassword: body.password }))
      .status
  ).toBe(400);
  expect((await call("password", first, body)).status).toBe(200);
  restart();
  for (const token of [first, second])
    expect((await call("password", token, body)).status).toBe(401);
  expect((await call("login", "", credentials)).status).toBe(401);
  expect(
    (await call("login", "", { ...credentials, password: body.newPassword }))
      .status
  ).toBe(200);
});

it("restricts the directory inventory to owner and Web sessions and only lists paths", async () => {
  const { dir, owner, call } = fixture();
  const paths = {
    config: dir,
    workspace: "/work",
    outputs: "/files",
    agent: "/agent",
    sessions: "/sessions",
    store: "/store",
  };
  expect((await call("directories")).status).toBe(401);
  const result = await call("directories", owner);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toEqual(paths);
  await call("account", owner, credentials);
  const { token } = (await (await call("login", "", credentials)).json()) as {
    token: string;
  };
  expect(await (await call("directories", token)).json()).toEqual(paths);
  await call("logout", token, {});
  expect((await call("directories", token)).status).toBe(401);
});

describe("Web first sign-in", () => {
  it("requires replacement before granting access and never restores the initial password", async () => {
    const { dir, owner, call, restart } = fixture();
    const file = (await prepareInitialWebAccount(dir, owner))!;
    const initial = {
      username: "admin",
      password: readFileSync(file, "utf8").trim(),
    };
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(await prepareInitialWebAccount(dir, owner)).toBe(file);
    expect(await (await call("login", "", initial)).json()).toEqual({
      mustChangePassword: true,
    });
    expect((await call("health", initial.password)).status).toBe(401);
    for (const newPassword of ["abcdefg", "        ", initial.password]) {
      expect(
        (await call("login", "", { ...initial, newPassword })).status
      ).toBe(400);
    }
    const change = { ...initial, newPassword: "abcdefgh" };
    const response = await call("login", "", change);
    expect(response.status).toBe(200);
    const { token } = (await response.json()) as { token: string };
    expect((await call("health", token)).status).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(await prepareInitialWebAccount(dir, owner)).toBeUndefined();
    restart();
    expect((await call("login", "", initial)).status).toBe(401);
    expect((await call("login", "", change)).status).toBe(401);
    expect(
      (await call("login", "", { ...initial, password: change.newPassword }))
        .status
    ).toBe(200);
  }, 15000);

  it("binds each installation to its owner and keeps owner recovery available", async () => {
    const { dir, owner, call } = fixture();
    const other = fixture();
    const file = (await prepareInitialWebAccount(dir, owner))!;
    const password = readFileSync(file, "utf8").trim();
    const otherFile = (await prepareInitialWebAccount(other.dir, other.owner))!;
    expect(readFileSync(otherFile, "utf8").trim()).not.toBe(password);
    const rotated = "rotated-owner";
    writeFileSync(tokenFilePath(dir), rotated);
    expect(await prepareInitialWebAccount(dir, rotated)).toBeUndefined();
    expect(
      (await call("login", "", { username: "admin", password })).status
    ).toBe(401);
    expect((await call("account", rotated, credentials)).status).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(await prepareInitialWebAccount(dir, rotated)).toBeUndefined();
    expect((await call("login", "", credentials)).status).toBe(200);
  }, 15000);
});

describe("Agent owner access", () => {
  it("accepts eight characters on owner reset without requiring mixed character types", async () => {
    const { owner, call } = fixture();
    for (const [password, status] of [
      ["1234567", 400],
      ["        ", 400],
      ["12345678", 200],
    ] as const) {
      expect(
        (await call("account", owner, { ...credentials, password })).status
      ).toBe(status);
    }
  });

  it("restores Web sessions after restart without retaining bearer keys or extending their lifetime", async () => {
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
    expect(readFileSync(join(dir, "web-account.json"), "utf8")).not.toContain(
      session
    );
    const { code } = (await (await call("invite", session, {})).json()) as {
      code: string;
    };
    restart();
    expect((await call("redeem", "", { code })).status).toBe(410);
    expect((await call("health", session)).status).toBe(200);
    expect((await call("account", session, credentials)).status).toBe(403);
    expect((await call("logout", session, {})).status).toBe(200);
    restart();
    expect((await call("health", session)).status).toBe(401);
    const another = await login();
    advance(8 * 3600000 - 1);
    restart();
    expect((await call("health", another)).status).toBe(200);
    advance(1);
    expect((await call("health", another)).status).toBe(401);
    const last = await login();
    expect((await call("account", owner, credentials)).status).toBe(200);
    restart();
    expect((await call("health", last)).status).toBe(401);
    const beforeRotation = await login();
    writeFileSync(tokenFilePath(dir), "new-owner");
    restart();
    expect((await call("health", beforeRotation)).status).toBe(401);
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
