/** Shared by Core, the admin UI and local receivers. The link never authorizes an API call. */
export function testLinkOrigin(origin: string | null, host: string) {
  if (!origin) return;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return;
  }
  if (url.origin !== origin || url.host !== host) return;
  if (
    url.protocol === "https:" ||
    (url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  )
    return origin;
}

export const testLinkFragment = "#notification-test=";
export const testProofPattern = /^[a-f0-9]{64}$/;

export function testLink(origin: string, proof: string) {
  return `${origin}/web/${testLinkFragment}${proof}`;
}

export function testLinkProof(hash: string) {
  if (!hash.startsWith(testLinkFragment)) return;
  const proof = hash.slice(testLinkFragment.length);
  if (testProofPattern.test(proof)) return proof;
}
