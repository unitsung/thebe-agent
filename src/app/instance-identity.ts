import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InstanceTarget } from "./instances.ts";

function loadKey(dir: string): Buffer {
  const path = join(dir, "instance-identity.key");
  try {
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error("Invalid instance identity key");
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = randomBytes(32);
  try {
    writeFileSync(path, key, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return loadKey(dir);
  }
  return key;
}

/** Keep bindings local to one Core. A public revision must not be a password verifier. */
export function createInstanceIdentity(dir: string) {
  let key: Buffer | undefined;
  const digest = (...fields: unknown[]) =>
    createHmac("sha256", (key ??= loadKey(dir)))
      .update(JSON.stringify(fields))
      .digest("base64url");
  return ({
    id,
    source,
    connection,
  }: Pick<InstanceTarget, "id" | "source" | "connection">) => ({
    instanceId: "ins_" + digest("instance", id),
    connectionRevision: "rev_" + digest("connection", id, source, connection),
  });
}
