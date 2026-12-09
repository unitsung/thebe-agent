import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentClient, ModelInfo } from "../../lib/agent-client.ts";

/** Loads the model catalog once and exposes a manual refresh. */
export function useAgentModels(client: AgentClient): {
  models: ModelInfo[];
  refreshModels: () => void;
} {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const mounted = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);

  const refreshModels = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    void client
      .listModels(controller.signal)
      .then((list) => {
        if (controller.signal.aborted || !mounted.current) return;
        setModels(list);
      })
      .catch(() => {
        // Best-effort model list refresh.
      });
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    refreshModels();
    return () => {
      mounted.current = false;
      controllerRef.current?.abort();
    };
  }, [refreshModels]);

  return { models, refreshModels };
}
