import React from "react";
import type { ConfirmProps } from "@douyinfe/semi-ui-19/lib/es/modal";
import { IconAlertTriangle, Modal } from "./index.ts";

export interface ConfirmDialogOptions {
  title: React.ReactNode;
  content?: React.ReactNode;
  okText?: string;
  cancelText?: string;
  type?: "confirm" | "info" | "success" | "warning" | "error";
}

/**
 * Ask for confirmation with a Semi modal instead of the browser's native
 * confirm dialog. Resolves true when the user accepts.
 */
export function confirmDialog({
  title,
  content,
  okText,
  cancelText,
  type = "warning",
}: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    Modal.confirm({
      title,
      content,
      okText,
      cancelText,
      type,
      icon: <IconAlertTriangle />,
      onOk: () => settle(true),
      onCancel: () => settle(false),
      afterClose: () => settle(false),
    } as ConfirmProps);
  });
}
