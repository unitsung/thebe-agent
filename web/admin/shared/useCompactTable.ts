import { useMemo, useSyncExternalStore } from "react";

export function useCompactTable(maxWidth: number) {
  const store = useMemo(() => {
    const query = window.matchMedia(`(max-width: ${maxWidth}px)`);
    return {
      subscribe(update: () => void) {
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
      },
      matches: () => query.matches,
    };
  }, [maxWidth]);
  return useSyncExternalStore(store.subscribe, store.matches);
}
