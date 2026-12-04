import { createHash, randomBytes } from "node:crypto";

const INVITE_LIFETIME_MS = 5 * 60_000;
const MAX_INVITATIONS = 100;

export function createPushInvitations(publicKey: string, now: () => Date) {
  const fingerprint = createHash("sha256")
    .update(Buffer.from(publicKey, "base64url"))
    .digest("hex");
  const active = new Map<string, number>();
  return {
    issue(origin: string) {
      const issuedAt = now().getTime();
      for (const [id, expiresAt] of active) {
        if (expiresAt <= issuedAt) active.delete(id);
      }
      if (active.size >= MAX_INVITATIONS) return undefined;
      const id = randomBytes(32).toString("base64url");
      const expiresAt = issuedAt + INVITE_LIFETIME_MS;
      active.set(id, expiresAt);
      const query = new URLSearchParams({
        core: origin,
        fingerprint,
        invite: id,
      });
      return {
        url: `thebe://pair?${query}`,
        expiresAt: new Date(expiresAt).toISOString(),
      };
    },
    consume(
      id: string,
      claimedFingerprint: string
    ): "accepted" | "mismatch" | "gone" {
      if (claimedFingerprint !== fingerprint) return "mismatch";
      const expiresAt = active.get(id);
      active.delete(id);
      return expiresAt !== undefined && expiresAt > now().getTime()
        ? "accepted"
        : "gone";
    },
  };
}

export type PushInvitations = ReturnType<typeof createPushInvitations>;
