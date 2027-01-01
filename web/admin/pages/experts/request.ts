import { useEffect, useRef, useState } from "react";
import type { AdminApi, Json } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

export function useExpertCopy() {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  function copy(en: string, cn: string) {
    return zh ? cn : en;
  }
  function failure(error: unknown) {
    if (error instanceof AdminApiError) {
      if (error.status === 403 || error.status === 401)
        return t("Access denied");
      if (error.status === 409)
        return copy(
          "The record changed. Refresh and review before retrying.",
          "记录已变更，请刷新后核对。"
        );
      if (error.status === 404)
        return copy(
          "This item is no longer available. Refresh the list.",
          "项目已不可用，请刷新列表。"
        );
      if (error.status === 400)
        return copy(
          "Check the name, model, tools and limits.",
          "请检查名称、模型、工具和限制。"
        );
    }
    if (error instanceof Error && error.message === "Incompatible response")
      return t(error.message);
    return copy(
      "Could not verify the result. Check the list before retrying.",
      "无法核实结果，请先核对列表再重试。"
    );
  }
  return { zh, language, t, copy, failure };
}

export function useRead<T>(
  api: AdminApi,
  path: string,
  parse: (json: Json) => T,
  poll?: (value: T) => boolean
) {
  const [revision, refresh] = useState(0);
  const [state, set] = useState<{ path: string; data?: T; error?: unknown }>();
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    if (!path) return;
    async function read() {
      try {
        const value = parse(await api(path));
        if (!alive) return;
        set({ path, data: value });
        if (poll?.(value)) timer = setTimeout(read, 2500);
      } catch (error) {
        if (alive) set({ path, error });
      }
    }
    void read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [api, path, revision, parse, poll]);
  return {
    ...(path === state?.path ? state : {}),
    reload() {
      set(undefined);
      refresh((n) => n + 1);
    },
  };
}

export function useMutation() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await operation();
    } catch (error) {
      setError(error);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { run, busy, error };
}
