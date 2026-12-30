import { setTimeout as wait } from "node:timers/promises";
import {
  testLink,
  testLinkOrigin,
  testLinkProof,
} from "../src/agent/communication/notifications/test-link.ts";

// A trusted inbox worker supplies exactly one test link via stdin. Never follow a received URL.
export async function reportDelivery(link, origin, token) {
  const host = URL.parse(origin)?.host;
  const proof = testLinkProof(URL.parse(link)?.hash ?? "");
  if (
    !host ||
    !token?.trim() ||
    !testLinkOrigin(origin, host) ||
    !proof ||
    link !== testLink(origin, proof)
  )
    return false;
  for (const delay of [0, 250, 1000]) {
    // A receiver can see the message just before Core commits its provider outcome.
    if (delay) await wait(delay);
    const response = await fetch(origin + "/v1/notifications/test/receipt", {
      method: "POST",
      headers: { "X-Thebe-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "received", proof }),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (response.status !== 409) return response.status === 200;
  }
  return false;
}

async function readReceipt() {
  let link = "";
  for await (const chunk of process.stdin) {
    link += chunk;
    if (link.length > 4096) return false;
  }
  return reportDelivery(
    link.trim(),
    process.env.THEBE_CORE_URL,
    process.env.THEBE_TOKEN
  );
}

if (import.meta.main) {
  if (await readReceipt().catch(() => false)) {
    console.log("Test delivery recorded");
  } else {
    console.error(
      "Could not record delivery. Check the test link, THEBE_CORE_URL and THEBE_TOKEN."
    );
    process.exitCode = 1;
  }
}
