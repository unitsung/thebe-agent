import React, { type HTMLAttributes, type ReactNode } from "react";
import { ConfigProvider, en_US, zh_CN } from "./index.ts";
import { useI18n } from "../i18n/index.ts";
import "./semi-surface.css";
import "../settings/settings.css";

interface SemiSurfaceProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children"
> {
  bodyProps?: HTMLAttributes<HTMLDivElement>;
  className?: string;
  children?: ReactNode;
}

export function SemiSurface({
  bodyProps,
  className = "",
  children,
  ...rest
}: SemiSurfaceProps): React.JSX.Element {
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
