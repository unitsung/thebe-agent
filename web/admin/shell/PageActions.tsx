import { Button, Space, Tooltip } from "@douyinfe/semi-ui-19";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function PageActions({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById("page-actions")), []);
  return slot
    ? createPortal(<Space spacing={4}>{children}</Space>, slot)
    : null;
}
export function PageAction({
  label,
  ...props
}: {
  label: string;
  id?: string;
  icon: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const button = <Button theme="borderless" aria-label={label} {...props} />;
  // A disabled trigger cannot receive mouseleave when its drawer opens.
  return props.disabled ? button : <Tooltip content={label}>{button}</Tooltip>;
}
