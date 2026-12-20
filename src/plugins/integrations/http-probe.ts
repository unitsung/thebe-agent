const PROBE_TIMEOUT_MS = 5_000;

export type ProbeResult = {
  ok: boolean;
  service: string;
  status: string;
  detail: string;
};

export async function probeHttp(
  service: string,
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<ProbeResult> {
  try {
    const response = await fetchWithTimeout(url, init, fetchImpl);
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        service,
        status: "unauthorized",
        detail: `HTTP ${response.status}`,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        service,
        status: `http_${response.status}`,
        detail: `HTTP ${response.status}`,
      };
    }
    return {
      ok: true,
      service,
      status: "online",
      detail: `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      service,
      status: "offline",
      detail: safeErrorMessage(error),
    };
  }
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function safeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(
    /([?&](?:token|apikey|api_key|secret|password)=)[^&\s]+/gi,
    "$1***"
  );
}
