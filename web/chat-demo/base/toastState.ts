import { useSyncExternalStore } from "react";

export type ToastTone = "info" | "error";

type ToastState = {
  id: number;
  message: string | null;
  tone: ToastTone;
};

const DURATION = 3000;

let state: ToastState = { id: 0, message: null, tone: "info" };
let timer = 0;
const listeners = new Set<() => void>();

const emit = (next: ToastState) => {
  state = next;
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useToast = () => useSyncExternalStore(subscribe, () => state);

export const showToast = (message: string, tone: ToastTone = "info") => {
  window.clearTimeout(timer);
  emit({ id: state.id + 1, message, tone });
  timer = window.setTimeout(() => {
    emit({ id: state.id, message: null, tone: "info" });
  }, DURATION);
};
