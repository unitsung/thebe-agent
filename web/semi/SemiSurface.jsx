import React from "react";
import { ConfigProvider, zh_CN } from "./index.js";
import "./semi-surface.css";
import "../settings/settings.css";

export function SemiSurface({ bodyProps, className = "", children, ...rest }) {
  const mergedClass = [
    "window-body",
    "semi-surface",
    "semi-always-light",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div {...bodyProps} {...rest} className={mergedClass}>
      <ConfigProvider locale={zh_CN}>{children}</ConfigProvider>
    </div>
  );
}
