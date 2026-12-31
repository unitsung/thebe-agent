import { randomUUID } from "node:crypto";

const length = 4096;

function videoHeader(bytes: Buffer) {
  return (
    bytes.readUInt32BE() === 0x1a45dfa3 ||
    ["ftyp", "moov", "mdat"].includes(bytes.toString("latin1", 4, 8)) ||
    (bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.toString("latin1", 8, 12) === "AVI ") ||
    [0, 188, 376, 564].every((offset) => bytes[offset] === 0x47)
  );
}

// Only the operator-configured server receives Emby credentials. A signed
// redirect gets one unauthenticated request and cannot redirect again.
export async function probeVideo(options: {
  fetchImpl: typeof fetch;
  url: string;
  sourceId: string;
  size: unknown;
  streamHosts: ReadonlySet<string>;
  headers: Record<string, string>;
  signal: AbortSignal;
}) {
  const { fetchImpl, url, sourceId, size, headers, signal } = options;
  if (signal.aborted) return "timeout";
  const params = new URLSearchParams({
    Static: "true",
    MediaSourceId: sourceId,
    PlaySessionId: randomUUID().replaceAll("-", ""),
  });
  try {
    const rangeHeaders = {
      Range: `bytes=0-${length - 1}`,
      "Accept-Encoding": "identity",
    };
    let response = await fetchImpl(`${url}?${params}`, {
      headers: { ...headers, ...rangeHeaders },
      redirect: "manual",
      signal,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location || !URL.canParse(location)) return "redirect";
      const target = new URL(location);
      if (
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        target.port ||
        !options.streamHosts.has(target.hostname)
      )
        return "redirect";
      response = await fetchImpl(target, {
        headers: rangeHeaders,
        credentials: "omit",
        redirect: "manual",
        signal,
      });
    }
    const reader = response.body?.getReader();
    try {
      const { status } = response;
      if (status === 404 || status === 410) return "not_found";
      if (status === 401 || status === 403) return "unauthorized";
      if (status >= 300 && status < 400) return "redirect";
      if (status !== 206 || !reader)
        return status === 200 ? "no_range" : "unavailable";
      const range = /^bytes 0-4095\/(\d+)$/i.exec(
        response.headers.get("content-range") ?? ""
      );
      const total = Number(range?.[1]);
      if (!Number.isSafeInteger(total) || total < length)
        return "invalid_range";
      if (typeof size === "number" && size > 0 && total !== size)
        return "size_mismatch";
      const header = Buffer.alloc(length);
      let offset = 0;
      while (offset < length) {
        const { value, done } = await reader.read();
        if (done || !value.length || value.length > length - offset)
          return "invalid_range";
        header.set(value, offset);
        offset += value.length;
      }
      return videoHeader(header) ? "header_verified" : "unknown_header";
    } finally {
      await reader?.cancel().catch(() => {});
    }
  } catch {
    return signal.aborted ? "timeout" : "unavailable";
  }
}
