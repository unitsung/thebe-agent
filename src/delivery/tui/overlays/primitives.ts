import {
  matchesKey,
  truncateToWidth,
  type TUI,
  Input,
  SelectList,
  type SelectItem,
  type SelectListTheme,
} from "../rendering/adapter.ts";
import type { RuntimeProvider } from "../../../agent/index.ts";
import { chalk, defaultSelectListTheme } from "../theme.ts";

// --- base.ts ---

export type DismissibleOverlay = { dismiss?: () => void };
export type DismissiblePicker = DismissibleOverlay;

export function dismissOverlay(component: unknown): void {
  const dismiss = (component as DismissibleOverlay | undefined)?.dismiss;
  dismiss?.();
}

export function insertOverlay(
  tui: TUI,
  component: unknown,
  focusBack?: unknown
): void {
  const index = focusBack ? tui.children.indexOf(focusBack as never) : -1;
  if (index >= 0) tui.children.splice(index, 0, component as never);
  else tui.addChild(component as never);
}

export function isConfirmKey(data: string): boolean {
  return (
    matchesKey(data, "enter") ||
    matchesKey(data, "return") ||
    data === "\r" ||
    data === "\n"
  );
}

export function sameProvider(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function fitLines(lines: string[], width: number): string[] {
  return lines.map((line) => truncateToWidth(line, width, ""));
}

// --- model-ref.ts ---

export function parseModelRef(ref: string): {
  providerId: string;
  modelId: string;
} {
  const trimmed = ref.trim();
  const slash = trimmed.indexOf("/");
  if (slash > 0) {
    return {
      providerId: trimmed.slice(0, slash),
      modelId: trimmed.slice(slash + 1),
    };
  }
  return { providerId: "", modelId: trimmed };
}

export function resolveListedProvider(
  providers: RuntimeProvider[],
  token: string
): RuntimeProvider | undefined {
  const lower = token.trim().toLowerCase();
  if (!lower) return undefined;
  return providers.find(
    (p) =>
      p.id.toLowerCase() === lower ||
      (p.displayName ?? "").toLowerCase() === lower
  );
}

export function sameProviderId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// --- prompt-input.ts ---

export function attachPromptInput(
  tui: TUI,
  options: {
    prompt: string;
    placeholder?: string;
    focusBack?: unknown;
    abortSignal?: AbortSignal;
    /** Hide typed characters while still returning the real value. */
    secret?: boolean;
  }
): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const input = new Input({
      prompt: options.prompt,
      placeholder: options.placeholder ?? "",
      placeholderStyle: (text) => chalk.dim(text),
    });
    if (options.secret) {
      const render = input.render.bind(input);
      input.render = (width: number) => {
        const value = input.getValue();
        if (!value) return render(width);
        input.setValue("•".repeat(value.length));
        const lines = render(width);
        input.setValue(value);
        return lines;
      };
    }
    let resolved = false;
    const finish = (value: string | null) => {
      if (resolved) return;
      resolved = true;
      tui.removeChild(input);
      if (options.focusBack) tui.setFocus(options.focusBack as never);
      tui.requestRender();
      resolvePromise(value);
    };
    if (options.abortSignal) {
      if (options.abortSignal.aborted) {
        finish(null);
        return;
      }
      options.abortSignal.addEventListener("abort", () => finish(null), {
        once: true,
      });
    }
    (input as unknown as DismissibleOverlay).dismiss = () => finish(null);
    input.onSubmit = (value) => finish(value);
    input.onEscape = () => finish(null);
    const originalHandleInput = input.handleInput.bind(input);
    input.handleInput = (keyData) => {
      originalHandleInput(keyData);
      tui.requestRender();
    };
    insertOverlay(tui, input, options.focusBack);
    tui.setFocus(input);
    tui.requestRender();
  });
}

// --- select-list.ts ---

export function attachSelectList(
  tui: TUI,
  items: SelectItem[],
  focusBack?: unknown,
  onSelectionChange?: (item: SelectItem) => void,
  theme?: SelectListTheme
): Promise<SelectItem | null> {
  return new Promise((resolvePromise) => {
    let resolved = false;
    let list: SelectList;
    const finish = (value: SelectItem | null) => {
      if (resolved) return;
      resolved = true;
      tui.removeChild(list);
      if (focusBack) tui.setFocus(focusBack as never);
      tui.requestRender();
      resolvePromise(value);
    };
    list = new SelectList(
      items,
      Math.min(items.length + 2, 10),
      theme ?? defaultSelectListTheme
    );
    const originalHandleInput = list.handleInput.bind(list);
    list.handleInput = (keyData) => {
      originalHandleInput(keyData);
      tui.requestRender();
    };
    if (onSelectionChange) list.onSelectionChange = onSelectionChange;
    list.onSelect = finish;
    list.onCancel = () => finish(null);
    (list as unknown as DismissibleOverlay).dismiss = () => finish(null);
    insertOverlay(tui, list, focusBack);
    tui.setFocus(list);
    tui.requestRender();
  });
}

export function attachModalSelectList(
  tui: TUI,
  items: SelectItem[],
  focusBack?: unknown,
  onSelectionChange?: (item: SelectItem) => void,
  theme?: SelectListTheme
): Promise<SelectItem | null> {
  return new Promise((resolvePromise) => {
    let resolved = false;
    let list: SelectList;
    let handle: ReturnType<TUI["showOverlay"]> | undefined;
    const finish = (value: SelectItem | null) => {
      if (resolved) return;
      resolved = true;
      handle?.hide();
      if (!handle) tui.removeChild(list);
      if (focusBack) tui.setFocus(focusBack as never);
      tui.requestRender();
      resolvePromise(value);
    };
    list = new SelectList(
      items,
      Math.min(items.length + 2, 10),
      theme ?? defaultSelectListTheme
    );
    const originalHandleInput = list.handleInput.bind(list);
    list.handleInput = (keyData) => {
      originalHandleInput(keyData);
      tui.requestRender();
    };
    if (onSelectionChange) list.onSelectionChange = onSelectionChange;
    list.onSelect = (item) => finish(item);
    list.onCancel = () => finish(null);
    (list as unknown as DismissibleOverlay).dismiss = () => finish(null);
    handle = tui.showOverlay(list, {
      width: "90%",
      maxHeight: "50%",
      anchor: "center",
    });
    tui.requestRender();
  });
}
