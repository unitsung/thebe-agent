import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";

export const VIEWPORT_PADDING = 8;

export type Side = "top" | "bottom";
export type Align = "start" | "center" | "end";

export type AnchoredPosition = {
  top: number;
  left?: number;
  right?: number;
  maxHeight?: number;
};

export type AnchoredOptions = {
  side?: Side;
  align?: Align;
  alignOffset?: number;
  offset?: number;
  maxHeight?: number;
  minSpace?: number;
  measureFirstChild?: boolean;
  measureKey?: unknown;
};

const clampLeft = (left: number, width: number) =>
  Math.max(
    VIEWPORT_PADDING,
    Math.min(left, window.innerWidth - width - VIEWPORT_PADDING)
  );

const alignLeft = (
  anchor: DOMRect,
  width: number,
  align: Align,
  alignOffset: number
) => {
  if (align === "center") {
    return clampLeft(
      anchor.left + anchor.width / 2 - width / 2 + alignOffset,
      width
    );
  }
  if (align === "end") {
    return Math.max(VIEWPORT_PADDING, anchor.right - width + alignOffset);
  }
  return clampLeft(anchor.left + alignOffset, width);
};

const resolveSide = (
  spaceAbove: number,
  spaceBelow: number,
  preferred: Side,
  needed: number
) => {
  const fitsAbove = spaceAbove >= needed;
  const fitsBelow = spaceBelow >= needed;
  if (fitsAbove && !fitsBelow) {
    return "top";
  }
  if (fitsBelow && !fitsAbove) {
    return "bottom";
  }
  if (fitsAbove) {
    return preferred;
  }
  return spaceAbove > spaceBelow ? "top" : "bottom";
};

export const useAnchoredPosition = <
  T extends HTMLElement,
  F extends HTMLElement,
>(
  open: boolean,
  {
    side = "bottom",
    align = "start",
    alignOffset = 0,
    offset = 4,
    maxHeight,
    minSpace = 160,
    measureFirstChild = false,
    measureKey,
  }: AnchoredOptions = {}
) => {
  const anchorRef = useRef<T | null>(null) as MutableRefObject<T | null>;
  const floatingRef = useRef<F | null>(null) as MutableRefObject<F | null>;
  const [position, setPosition] = useState<AnchoredPosition | null>(null);

  const applyPosition = useCallback((next: AnchoredPosition) => {
    setPosition((previous) =>
      previous &&
      previous.top === next.top &&
      previous.left === next.left &&
      previous.right === next.right &&
      previous.maxHeight === next.maxHeight
        ? previous
        : next
    );
  }, []);

  const getAnchor = useCallback(
    () =>
      measureFirstChild
        ? (anchorRef.current?.firstElementChild as HTMLElement | null)
        : anchorRef.current,
    [anchorRef, measureFirstChild]
  );

  const update = useCallback(() => {
    const anchor = getAnchor();
    const floating = floatingRef.current;
    if (!anchor || !floating) {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const spaceAbove = rect.top - offset - VIEWPORT_PADDING;
    const spaceBelow =
      window.innerHeight - rect.bottom - offset - VIEWPORT_PADDING;

    if (maxHeight === undefined) {
      const { width, height } = floating.getBoundingClientRect();
      const resolved = resolveSide(spaceAbove, spaceBelow, side, height);
      applyPosition({
        top:
          resolved === "top"
            ? rect.top - offset - height
            : rect.bottom + offset,
        left: alignLeft(rect, width, align, alignOffset),
      });
      return;
    }

    const resolved = resolveSide(spaceAbove, spaceBelow, side, minSpace);
    const available = Math.max(0, resolved === "top" ? spaceAbove : spaceBelow);
    const height = Math.max(
      40,
      Math.min(maxHeight, available, floating.scrollHeight + 2)
    );
    applyPosition({
      top:
        resolved === "top"
          ? Math.max(VIEWPORT_PADDING, rect.top - offset - height)
          : rect.bottom + offset,
      right: Math.max(VIEWPORT_PADDING, window.innerWidth - rect.right),
      maxHeight: height,
    });
  }, [
    align,
    alignOffset,
    applyPosition,
    floatingRef,
    getAnchor,
    maxHeight,
    minSpace,
    offset,
    side,
  ]);

  useLayoutEffect(() => {
    if (open) {
      update();
    }
  }, [measureKey, open, update]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const floating = floatingRef.current;
    if (!floating) {
      return;
    }
    const anchor = getAnchor();
    const observer = new ResizeObserver(() => update());
    observer.observe(floating);
    if (anchor) {
      observer.observe(anchor);
    }
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", update);
    };
  }, [floatingRef, getAnchor, open, update]);

  useEffect(() => {
    if (!open) {
      setPosition(null);
    }
  }, [open]);

  return { anchorRef, floatingRef, position };
};

export const useDelayedOpen = () => {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const schedule = useCallback((next: boolean, delay: number) => {
    window.clearTimeout(timer.current);
    if (delay <= 0) {
      setOpen(next);
      return;
    }
    timer.current = window.setTimeout(() => setOpen(next), delay);
  }, []);
  const cancel = useCallback(() => window.clearTimeout(timer.current), []);
  return { open, setOpen, schedule, cancel };
};
