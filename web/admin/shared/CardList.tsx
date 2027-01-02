import { useEffect, useState, type ReactNode } from "react";
import { Empty, Spin } from "@douyinfe/semi-ui-19";
import { Pager, usePageSize } from "./Pager.tsx";
import { errorMessage } from "./api.ts";
import { LoadError } from "./LoadError.tsx";
import "./entity.css";

/** A paged grid of cards. Give it a `key` that changes with the search. */
export function CardList<T>({
  rows,
  render,
  empty,
}: {
  rows: T[];
  render: (row: T) => ReactNode;
  empty: string;
}) {
  const [page, setPage] = useState(1);
  const size = usePageSize();
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  if (!rows.length) return <Empty description={empty} />;
  return (
    <>
      <div className="entity-grid">
        {rows.slice((current - 1) * size, current * size).map(render)}
      </div>
      <Pager page={current} total={rows.length} onChange={setPage} />
    </>
  );
}

/** Loads again when `key` changes; an empty key loads nothing. */
export function useRemote<T>(key: string, load: () => Promise<T>) {
  const [state, set] = useState<{ key: string; data?: T; error?: string }>({
    key,
  });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!key) return;
    let live = true;
    set({ key });
    load().then(
      (data) => live && set({ key, data }),
      (error) => live && set({ key, error: errorMessage(error) })
    );
    return () => {
      live = false;
    };
    // `load` is rebuilt every render; `key` names what it reads.
  }, [key, attempt]);
  const fresh = state.key === key ? state : { key };
  return {
    data: fresh.data,
    error: fresh.error,
    reload: () => retry((count) => count + 1),
  };
}

export function Remote<T>({
  source,
  title,
  children,
}: {
  source: ReturnType<typeof useRemote<T>>;
  title: string;
  children: (data: T) => ReactNode;
}) {
  if (source.error) {
    return (
      <LoadError title={title} detail={source.error} onRetry={source.reload} />
    );
  }
  return source.data === undefined ? <Spin /> : <>{children(source.data)}</>;
}
