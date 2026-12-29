export type RelayCapabilities = {
  relayStatus: "approval_only" | "extended" | "unknown";
  testPushAvailable?: true;
  ticketAlertsAvailable?: true;
  coreRevocationAvailable?: true;
};

/** Only paired relays advertise extensions. Approvals never depend on discovery. */
export function createRelayCapabilities(options: {
  relayUrl: string;
  fetch?: typeof fetch;
  now: () => Date;
}) {
  const send = options.fetch ?? fetch;
  const endpoint = new URL("/v1/capabilities", options.relayUrl);
  let cached: { value: RelayCapabilities; expires: number } | undefined;
  let pending: Promise<RelayCapabilities> | undefined;

  async function probe(): Promise<RelayCapabilities> {
    const unknown: RelayCapabilities = { relayStatus: "unknown" };
    try {
      const response = await send(endpoint, {
        method: "GET",
        signal: AbortSignal.timeout(2_000),
        redirect: "error",
        cache: "no-store",
      });
      if (response.status === 404) return { relayStatus: "approval_only" };
      if (response.status !== 200) return unknown;
      const data = (await response.json()) as Record<string, unknown> | null;
      if (
        data?.protocol !== "thebe-push-v3" ||
        !Array.isArray(data.events) ||
        !data.events.includes("thebe.permission") ||
        !data.events.every((event: unknown) => typeof event === "string")
      )
        return unknown;
      const tests = data.events.includes("thebe.push_test");
      const tickets = data.events.includes("thebe.ticket");
      const revoke = data.revokeByCore === true;
      return {
        relayStatus: tests || tickets || revoke ? "extended" : "approval_only",
        ...(tests ? { testPushAvailable: true } : {}),
        ...(tickets ? { ticketAlertsAvailable: true } : {}),
        ...(revoke ? { coreRevocationAvailable: true } : {}),
      };
    } catch {
      return unknown;
    }
  }

  // Share concurrent probes. Explicit writes recheck even a recent positive read.
  return function capabilities(refresh = false): Promise<RelayCapabilities> {
    if (pending) return pending;
    if (!refresh && cached && cached.expires > options.now().getTime())
      return Promise.resolve(cached.value);
    pending = probe()
      .then((value) => {
        const ttl = value.relayStatus === "unknown" ? 5_000 : 30_000;
        cached = { value, expires: options.now().getTime() + ttl };
        return value;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}
