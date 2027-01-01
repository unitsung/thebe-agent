import { useState, useEffect } from "react";
import { Button } from "@douyinfe/semi-ui-19";
import { IconCopy, IconTick } from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";

// Adapted from ThebeWeb Next's clipboard helper for HTTP on a LAN.
const copyText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for non-HTTPS LAN access where Clipboard API is restricted.
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.style.cssText =
    "position:fixed;top:0;left:0;opacity:0;font-size:16px";

  try {
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
};

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useAdminLocale();
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <Button
      type="tertiary"
      theme="borderless"
      className="chat-icon"
      icon={
        status === "Copied" ? <IconTick /> : status ? undefined : <IconCopy />
      }
      title={t(status || label)}
      aria-label={t(status || label)}
      onClick={async () =>
        setStatus((await copyText(text)) ? "Copied" : "Copy manually")
      }
    >
      {status === "Copy manually" ? t(status) : null}
    </Button>
  );
}
