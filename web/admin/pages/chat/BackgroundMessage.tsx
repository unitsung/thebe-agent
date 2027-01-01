import { useState } from "react";
import { Button } from "@douyinfe/semi-ui-19";
import { IconChevronDown, IconChevronRight } from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { Entry } from "./Thread.tsx";

export function BackgroundMessage({ message }: { message: Entry }) {
  const [expanded, show] = useState(false);
  const { language } = useAdminLocale();
  const zh = language === "zh-CN";
  return (
    <div className="chat-background">
      <Button
        theme="borderless"
        type="tertiary"
        icon={expanded ? <IconChevronDown /> : <IconChevronRight />}
        aria-expanded={expanded}
        onClick={() => show(!expanded)}
      >
        {message.role === "user"
          ? zh
            ? "后台活动指令"
            : "Background instructions"
          : zh
            ? "后台活动回复"
            : "Background response"}
      </Button>
      {expanded && <div className="chat-text">{message.text}</div>}
    </div>
  );
}
