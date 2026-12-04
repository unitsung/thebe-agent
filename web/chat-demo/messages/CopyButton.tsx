import { useEffect, useRef, useState } from "react";
import { copyText } from "../base/clipboard.ts";
import { IconCheckOutline16, IconCopyOutline16 } from "../base/icons.tsx";
import { IconButton } from "../base/IconButton.tsx";
import { showToast } from "../base/toastState.ts";
import { useI18n } from "../../i18n/index.ts";

export const CopyButton = ({ text }: { text: string }) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <IconButton
      icon={copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
      tooltip={copied ? t("已复制") : t("复制")}
      tooltipPlacement="bottom"
      onClick={async () => {
        if (copied) {
          return;
        }
        if (!(await copyText(text))) {
          showToast(t("复制失败"), "error");
          return;
        }
        setCopied(true);
        timerRef.current = setTimeout(() => setCopied(false), 1000);
      }}
    />
  );
};
