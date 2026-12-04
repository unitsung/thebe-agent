import clsx from "clsx";
import { memo } from "react";
import { IconFileOutline16 } from "../base/icons.tsx";
import { translate, useI18n } from "../../i18n/index.js";
import { CopyButton } from "./CopyButton.tsx";
import styles from "./UserMessage.module.css";

export interface MessageAttachment {
  mediaType?: string;
  name?: string;
  previewUrl?: string;
}

function attachmentLabel(item: MessageAttachment): string {
  if (item.name?.trim()) return item.name.trim();
  if (item.mediaType?.startsWith("image/")) return translate("图片附件");
  return item.mediaType || translate("文件附件");
}

export const UserMessage = memo(function UserMessage({
  text,
  attachments,
  isFirst,
  isLast,
}: {
  text: string;
  attachments?: MessageAttachment[];
  isFirst: boolean;
  isLast: boolean;
}) {
  const { t } = useI18n();
  const list = attachments ?? [];

  return (
    <div className={clsx(styles.container, isFirst && styles.isFirst)}>
      {list.length > 0 ? (
        <div className={styles.attachments} aria-label={t("消息附件")}>
          {list.map((item, index) =>
            item.previewUrl ? (
              <div
                key={`${item.name ?? item.mediaType ?? "img"}-${index}`}
                className={styles.imageThumb}
                title={attachmentLabel(item)}
              >
                <img src={item.previewUrl} alt={attachmentLabel(item)} />
              </div>
            ) : (
              <span
                key={`${item.name ?? item.mediaType ?? "file"}-${index}`}
                className={styles.fileChip}
              >
                <IconFileOutline16 />
                <span>{attachmentLabel(item)}</span>
              </span>
            )
          )}
        </div>
      ) : null}
      {text.trim() ? (
        <div className={styles.bubble}>
          <span className="sr-only">{t("你：")}</span>
          {text}
        </div>
      ) : null}
      {text.trim() ? (
        <div className={styles.bottom}>
          <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            <CopyButton text={text} />
          </div>
        </div>
      ) : null}
    </div>
  );
});
