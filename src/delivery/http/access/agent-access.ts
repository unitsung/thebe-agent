import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../../atomic-write.ts";
import { json, readJson } from "../http-helpers.ts";
import {
  createDeviceToken,
  readDeviceTokens,
  revokeDeviceToken,
  type TokenCaller,
} from "./token-store.ts";

export type AccessOptions = {
  dir: string;
  directories?: {
    workspace: string;
    outputs: string;
    agent: string;
    sessions: string;
    store: string;
  };
  webOrigin?: string;
  owner: () => string | undefined;
  now?: () => number;
};
type Account = {
  username: string;
  salt: string;
  hash: string;
  owner: string;
  initial?: boolean;
  sessions?: { id: string; expires: number }[];
};
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const secret = () => randomBytes(32).toString("hex");
const devicePattern = /^phone-[a-f0-9]{16}$/;
const reply = (body: object, status = 200) =>
  json(body, status, { "cache-control": "no-store" });
const fail = (status: number, error: string) => reply({ error }, status);
const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
      (error, value) => (error ? reject(error) : resolve(value))
    );
  });

const initialFile = (dir: string) => join(dir, "web-initial-password");
const verifierFile = (dir: string) => join(dir, "web-account.json");

function storedAccount(file: string): Account | undefined {
  if (!existsSync(file)) return;
  return JSON.parse(readFileSync(file, "utf8")) as Account;
}

async function createAccount(
  username: string,
  password: string,
  owner: string
): Promise<Account> {
  const salt = secret();
  const hash = (await derive(password, salt)).toString("hex");
  return { username, salt, hash, owner };
}

// Only the Web server provisions credentials. CLI and ACP also bootstrap Core.
export async function prepareInitialWebAccount(dir: string, ownerKey: string) {
  const file = verifierFile(dir);
  const path = initialFile(dir);
  const stored = storedAccount(file);
  if (stored) {
    if (stored.initial && stored.owner === digest(ownerKey) && existsSync(path))
      return path;
    return;
  }
  const password = randomBytes(15).toString("base64url");
  const account = await createAccount("admin", password, digest(ownerKey));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path, password + "\n", { mode: 0o600, flag: "wx" });
  try {
    writeFileSync(file, JSON.stringify({ ...account, initial: true }), {
      mode: 0o600,
      flag: "wx",
    });
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return path;
}

export function createAgentAccess({
  dir,
  directories,
  webOrigin,
  owner,
  now = Date.now,
}: AccessOptions) {
  const accountFile = verifierFile(dir);
  let pending:
    | { hash: string; expires: number; owner: string; issuer: string }
    | undefined;
  let busy = false;
  let attempts: number[] = [];
  const currentOwner = () => {
    const key = owner();
    return key ? digest(key) : undefined;
  };
  function account() {
    const value = storedAccount(accountFile);
    if (value && value.owner === currentOwner()) return value;
  }
  function prune() {
    if (pending && now() >= pending.expires) pending = undefined;
  }
  function activeSessions(stored = account()) {
    if (!stored || stored.initial || !Array.isArray(stored.sessions)) return [];
    const time = now();
    return stored.sessions.filter(
      (s) => s && Number.isSafeInteger(s.expires) && time < s.expires
    );
  }
  function saveSessions(stored: Account, sessions: Account["sessions"]) {
    // Replacing the account also invalidates every session in the same atomic write.
    writeFileAtomicSync(accountFile, JSON.stringify({ ...stored, sessions }), {
      mode: 0o600,
    });
  }
  function verify(token: string): TokenCaller | undefined {
    if (!/^web_[a-f0-9]{64}$/.test(token)) return;
    const id = digest(token);
    if (!activeSessions().some((session) => session.id === id)) return;
    return { name: "web:" + id.slice(0, 12), fingerprint: id };
  }
  async function handle(
    request: Request,
    path: string,
    caller: TokenCaller | undefined,
    credential: string,
    quiesced: () => boolean
  ) {
    const origin = request.headers.get("origin");
    if (origin && origin !== webOrigin) {
      let host: string;
      try {
        host = new URL(origin).host;
      } catch {
        return fail(403, "Invalid origin");
      }
      if (host !== (request.headers.get("host") ?? new URL(request.url).host))
        return fail(403, "Invalid origin");
    }
    const action = path.slice("/v1/access".length);
    const isOwner = caller?.name === "default" || caller?.name === "env";
    const publicRoute = action === "/login" || action === "/redeem";
    if (!publicRoute && !isOwner && !verify(credential))
      return fail(caller ? 403 : 401, "Sign in as the owner");
    prune();
    if (request.method === "GET" && action === "/directories") {
      return reply({
        config: dir,
        workspace: directories?.workspace,
        outputs: directories?.outputs,
        agent: directories?.agent,
        sessions: directories?.sessions,
        store: directories?.store,
      });
    }
    if (request.method === "GET" && action === "") {
      const devices = readDeviceTokens(dir)
        .filter((d) => devicePattern.test(d.name))
        .map(({ name, createdAt }) => ({ name, createdAt }));
      const stored = account();
      return reply({
        accountSet: !!stored && !stored.initial,
        owner: isOwner,
        devices,
        pairing: pending?.issuer === digest(credential),
      });
    }
    if (request.method !== "POST") return fail(405, "POST required");
    if (
      !request.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/json")
    )
      return fail(415, "JSON required");
    const body = await readJson(request);
    const ownerId = currentOwner();
    if (!ownerId) return fail(403, "Owner access disabled");
    // The request body may have been streamed across a logout or key rotation.
    const issuer = digest(credential);
    if (!publicRoute && !(isOwner && issuer === ownerId) && !verify(credential))
      return fail(401, "Sign in again");
    if (action === "/logout") {
      const stored = account();
      if (!isOwner && stored)
        saveSessions(
          stored,
          activeSessions(stored).filter((s) => s.id !== issuer)
        );
      if (pending?.issuer === issuer) pending = undefined;
      return reply({ ok: true });
    }
    if (action !== "/login" && quiesced())
      return fail(503, "Core is quiesced for maintenance");
    const change = action === "/password";
    if (action === "/account" || action === "/login" || change) {
      const setup = action === "/account";
      if (setup && !isOwner)
        return fail(403, "The shared owner key is required");
      if (change && !verify(credential))
        return fail(403, "Web session required");
      const stored = account();
      const user = change
        ? stored?.username
        : typeof body.username === "string"
          ? body.username.trim()
          : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!user || user.length > 64 || !password || password.length > 512)
        return fail(400, "Invalid account fields");
      attempts = attempts.filter((time) => time > now() - 60000);
      if (busy || (!setup && attempts.length >= 6))
        return fail(429, "Try again in a minute");
      busy = true;
      try {
        if (!setup) {
          attempts.push(now());
          if (!stored) return fail(401, "Invalid username or password");
          const key = await derive(password, stored.salt);
          if (currentOwner() !== ownerId || account()?.hash !== stored.hash)
            return fail(401, "Sign in again");
          if (
            !timingSafeEqual(key, Buffer.from(stored.hash, "hex")) ||
            stored.username !== user
          )
            return change
              ? fail(400, "Incorrect current password")
              : fail(401, "Invalid username or password");
          if (stored.initial && body.newPassword === undefined) {
            attempts = [];
            return reply({ mustChangePassword: true });
          }
          if (!change && !stored.initial && body.newPassword !== undefined)
            return fail(400, "Sign in again");
        }
        if (setup || stored?.initial || change) {
          const next = setup ? password : body.newPassword;
          if (
            typeof next !== "string" ||
            next.length > 512 ||
            Array.from(next).length < 8 ||
            !next.trim()
          )
            return fail(400, "Use at least 8 characters");
          if (!setup && next === password)
            return fail(400, "Choose a different password");
          const replaceInitial = storedAccount(accountFile)?.initial;
          const updated = await createAccount(user, next, ownerId);
          if (change && !verify(credential)) return fail(401, "Sign in again");
          if (currentOwner() !== ownerId || account()?.hash !== stored?.hash)
            return fail(401, "Sign in again");
          if (quiesced()) return fail(503, "Core is quiesced for maintenance");
          writeFileAtomicSync(accountFile, JSON.stringify(updated), {
            mode: 0o600,
          });
          attempts = [];
          pending = undefined;
          if (replaceInitial) rmSync(initialFile(dir), { force: true });
          if (setup || change) return reply({ ok: true });
        }
        attempts = [];
        const token = "web_" + secret();
        // A logout can run during password verification. Always merge into the latest account.
        const current = account();
        if (!current || current.initial) return fail(401, "Sign in again");
        saveSessions(current, [
          ...activeSessions(current).slice(-11),
          { id: digest(token), expires: now() + 8 * 3600000 },
        ]);
        return reply({ token });
      } finally {
        busy = false;
      }
    }
    if (action === "/invite") {
      const code = secret();
      pending = {
        hash: digest(code),
        expires: now() + 120000,
        owner: ownerId,
        issuer,
      };
      return reply({ code, expiresIn: 120 });
    }
    if (action === "/cancel") {
      if (pending?.issuer === issuer) pending = undefined;
      return reply({ ok: true });
    }
    if (action === "/redeem") {
      if (
        !pending ||
        pending.expires <= now() ||
        pending.owner !== ownerId ||
        typeof body.code !== "string" ||
        pending.hash !== digest(body.code) ||
        (pending.issuer !== ownerId &&
          !activeSessions().some((s) => s.id === pending?.issuer))
      )
        return fail(410, "Pairing code expired or already used");
      // Consume before issuing the device credential. No awaits between checking and writing.
      pending = undefined;
      const result = createDeviceToken({
        configDir: dir,
        name: "phone-" + randomBytes(8).toString("hex"),
      });
      return result.ok
        ? reply({ token: result.token })
        : fail(503, "Unable to register phone");
    }
    if (
      action === "/revoke" &&
      typeof body.name === "string" &&
      devicePattern.test(body.name)
    ) {
      const removed = revokeDeviceToken({ configDir: dir, name: body.name });
      return removed ? reply({ ok: true }) : fail(404, "Unknown device");
    }
    return fail(404, "Unknown action");
  }
  return { handle, verify };
}
