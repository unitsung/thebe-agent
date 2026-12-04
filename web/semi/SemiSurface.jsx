import React from "react";
import { ConfigProvider, en_US, zh_CN } from "./index.js";
import { useI18n } from "../i18n/index.js";
import "./semi-surface.css";
import "../settings/settings.css";

export function SemiSurface({ bodyProps, className = "", children, ...rest }) {
  const { locale } = useI18n();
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
      <ConfigProvider locale={locale === "en" ? en_US : zh_CN}>
        {children}
      </ConfigProvider>
    </div>
  );
}
