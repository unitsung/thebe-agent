import { Button, Empty, Tooltip } from "@douyinfe/semi-ui-19";
import { IconAlertCircle, IconRefresh } from "@douyinfe/semi-icons";
import { useAdminLocale } from "./locale.tsx";

const OFFLINE = /failed to fetch|networkerror|load failed/i;

/** A failed read: what happened and, when it can be repeated, a retry icon. */
export function LoadError({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
}) {
  const { language } = useAdminLocale();
  const zh = language === "zh-CN";
  const retry = zh ? "重试" : "Retry";
  return (
    <div role="alert" className="load-error">
      <Empty
        image={<IconAlertCircle size="extra-large" />}
        title={title}
        description={
          detail && OFFLINE.test(detail)
            ? zh
              ? "连接不到 Thebe Core，请确认它正在运行。"
              : "Cannot reach Thebe Core. Check that it is running."
            : detail
        }
      >
        {onRetry && (
          <Tooltip content={retry}>
            <Button
              icon={<IconRefresh />}
              aria-label={retry}
              onClick={onRetry}
            />
          </Tooltip>
        )}
      </Empty>
    </div>
  );
}
