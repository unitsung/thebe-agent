import { OpenListStrmRepairProvider } from "./strm-repair.ts";
import { OpenListBackgroundTaskProvider } from "./tasks.ts";

// --- credentials.ts ---

export type OpenListCredentials = { baseUrl: string; token: string };

/** OpenList's address and token, from the first variable that is set. */
export function openListCredentialsFromEnv(
  env: Record<string, string | undefined>
): OpenListCredentials | undefined {
  const baseUrl = pick(env.THEBE_OPENLIST_BASE_URL, env.OPENLIST_BASE_URL);
  const token = pick(env.THEBE_OPENLIST_TOKEN, env.OPENLIST_TOKEN);
  if (!baseUrl || !token) return undefined;
  return { baseUrl, token };
}

function pick(...values: Array<string | undefined>): string {
  return (
    values
      .map((value) => value?.trim() ?? "")
      .find((value) => value.length > 0) ?? ""
  );
}

// --- index.ts ---

export { OpenListStrmRepairProvider } from "./strm-repair.ts";
export type { OpenListStrmRepairProviderOptions } from "./strm-repair.ts";
export { OpenListBackgroundTaskProvider } from "./tasks.ts";
export type { OpenListBackgroundTaskProviderOptions } from "./tasks.ts";

/** Build the optional provider owned by the Core composition root. */
export function createOpenListStrmRepairProvider(
  credentials: OpenListCredentials
): OpenListStrmRepairProvider {
  return new OpenListStrmRepairProvider(credentials);
}

export function createOpenListBackgroundTaskProvider(
  credentials: OpenListCredentials
): OpenListBackgroundTaskProvider {
  return new OpenListBackgroundTaskProvider(credentials);
}

export function createOpenListStrmRepairProviderFromEnv(
  env: Record<string, string | undefined> = process.env
): OpenListStrmRepairProvider | undefined {
  const credentials = openListCredentialsFromEnv(env);
  return credentials
    ? createOpenListStrmRepairProvider(credentials)
    : undefined;
}

export function createOpenListBackgroundTaskProviderFromEnv(
  env: Record<string, string | undefined> = process.env
): OpenListBackgroundTaskProvider | undefined {
  const credentials = openListCredentialsFromEnv(env);
  return credentials
    ? createOpenListBackgroundTaskProvider(credentials)
    : undefined;
}
