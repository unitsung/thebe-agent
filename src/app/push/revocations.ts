import type { DeviceRegistry } from "../../delivery/http/access/devices.ts";
import type { PushIdentity } from "./identity.ts";
import type { RelayCapabilities } from "./capabilities.ts";

export function createPushRevocations(options: {
  devices: DeviceRegistry;
  identity: PushIdentity;
  capabilities(): Promise<RelayCapabilities>;
  relayUrl: string;
  fetch?: typeof fetch;
  now: () => Date;
}) {
  const send = options.fetch ?? fetch;
  const endpoint = new URL(
    "/v1/registrations/revoke-by-core",
    options.relayUrl
  );
  let attempt: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  // Persisted pending registrations retry immediately after a Core restart.
  const retries = new Map<string, { after: number; delay: number }>();

  function flush() {
    attempt ??= (async () => {
      for (const device of await options.devices.listManaged()) {
        if (device.revocation !== "pending" || !device.relayDeviceId) continue;
        const now = options.now().getTime();
        const previous = retries.get(device.registrationId);
        if (previous && previous.after > now) continue;
        const delay = Math.min((previous?.delay ?? 15_000) * 2, 15 * 60_000);
        retries.set(device.registrationId, { delay, after: now + delay });
        if (!(await options.capabilities()).coreRevocationAvailable) continue;
        const { relayDeviceId } = device;
        const { publicKey: corePublicKey, sign } = options.identity;
        const ts = Math.floor(options.now().getTime() / 1000);
        const signature = sign(
          JSON.stringify([
            "thebe-push-core-revoke-v1",
            corePublicKey,
            relayDeviceId,
            ts,
          ])
        );
        try {
          const response = await send(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              corePublicKey,
              relayDeviceId,
              ts,
              signature,
            }),
            signal: AbortSignal.timeout(5000),
            redirect: "error",
          });
          if (response.status === 204) {
            await options.devices.revoke(device.registrationId, true);
            retries.delete(device.registrationId);
          }
        } catch {
          // The local revocation stays in force. The next pass retries synchronization.
        }
      }
    })()
      .catch(() => {})
      .finally(() => {
        attempt = undefined;
      });
    return attempt;
  }

  return {
    flush,
    revocationCheck(registrationId: string) {
      const retry = retries.get(registrationId);
      if (!retry) return;
      return {
        lastAt: new Date(retry.after - retry.delay).toISOString(),
        nextAt: new Date(retry.after).toISOString(),
      };
    },
    start() {
      if (timer) return;
      timer = setInterval(() => void flush(), 15_000);
      timer.unref();
      void flush();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await attempt;
    },
  };
}
